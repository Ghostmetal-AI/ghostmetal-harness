import net from 'node:net';
import tls from 'node:tls';
import { Agent } from 'undici';

function readExact(socket, length) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const cleanup = () => {
      socket.off('readable', onReadable);
      socket.off('error', onError);
      socket.off('close', onClose);
      socket.off('end', onClose);
    };
    const onError = err => { cleanup(); reject(err); };
    const onClose = () => { cleanup(); reject(new Error('SOCKS5 proxy closed connection unexpectedly')); };
    const onReadable = () => {
      while (total < length) {
        const chunk = socket.read(length - total) ?? socket.read();
        if (!chunk) break;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (total + buf.length > length) {
          const need = length - total;
          chunks.push(buf.subarray(0, need));
          total = length;
          socket.unshift(buf.subarray(need));
        } else {
          chunks.push(buf);
          total += buf.length;
        }
      }
      if (total >= length) {
        cleanup();
        resolve(Buffer.concat(chunks, length));
      }
    };
    socket.on('readable', onReadable);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.once('end', onClose);
    onReadable();
  });
}

/**
 * Perform an RFC 1928 / RFC 1929 SOCKS5 CONNECT handshake over an already-connected socket.
 * Uses ATYP=0x03 (domain name) by default so DNS is resolved remotely by the proxy (socks5h).
 */
export async function socks5Handshake(socket, { host, port, username = '', password = '' }) {
  const hasAuth = Boolean(username || password);
  const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
  socket.write(greeting);

  const methodReply = await readExact(socket, 2);
  if (methodReply[0] !== 0x05) throw new Error('Invalid SOCKS5 version in proxy greeting');
  const method = methodReply[1];
  if (method === 0xff) throw new Error('SOCKS5 proxy rejected authentication methods');

  if (method === 0x02) {
    if (!hasAuth) throw new Error('SOCKS5 proxy requires username/password authentication');
    const userBuf = Buffer.from(username, 'utf8');
    const passBuf = Buffer.from(password, 'utf8');
    if (userBuf.length > 255 || passBuf.length > 255) throw new Error('SOCKS5 credentials exceed 255 bytes');
    socket.write(Buffer.concat([Buffer.from([0x01, userBuf.length]), userBuf, Buffer.from([passBuf.length]), passBuf]));
    const authReply = await readExact(socket, 2);
    if (authReply[0] !== 0x01 || authReply[1] !== 0x00) {
      throw Object.assign(new Error('SOCKS5 proxy authentication failed'), { code: 'ECONNREFUSED' });
    }
  } else if (method !== 0x00) {
    throw new Error(`Unsupported SOCKS5 auth method: ${method}`);
  }

  const hostBuf = Buffer.from(host, 'utf8');
  if (hostBuf.length === 0 || hostBuf.length > 255) throw new Error('Invalid target hostname for SOCKS5');
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(Number(port), 0);

  // ATYP=0x03 (domain) delegates DNS resolution to the proxy server (no local DNS leak).
  const req = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]);
  socket.write(req);

  const head = await readExact(socket, 4);
  if (head[0] !== 0x05) throw new Error('Invalid SOCKS5 version in CONNECT reply');
  if (head[1] !== 0x00) {
    throw Object.assign(new Error(`SOCKS5 CONNECT failed with reply code 0x${head[1].toString(16)}`), { code: 'ECONNREFUSED' });
  }
  const atyp = head[3];
  if (atyp === 0x01) await readExact(socket, 4 + 2);
  else if (atyp === 0x04) await readExact(socket, 16 + 2);
  else if (atyp === 0x03) {
    const lenBuf = await readExact(socket, 1);
    await readExact(socket, lenBuf[0] + 2);
  } else {
    throw new Error(`Unsupported SOCKS5 address type: ${atyp}`);
  }
}

export function createSocks5Agent(proxyUrl, { connectTimeout = 15000, bodyTimeout = 600000, headersTimeout = 600000 } = {}) {
  const parsed = new URL(proxyUrl);
  const proxyHost = parsed.hostname;
  const proxyPort = Number(parsed.port || 1080);
  const username = decodeURIComponent(parsed.username || '');
  const password = decodeURIComponent(parsed.password || '');

  return new Agent({
    bodyTimeout,
    headersTimeout,
    connect(options, callback) {
      const targetHost = options.hostname;
      const targetPort = Number(options.port || (options.protocol === 'https:' ? 443 : 80));
      let settled = false;
      const done = (err, sock) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback(err, sock);
      };

      const rawSocket = net.connect({ host: proxyHost, port: proxyPort });
      const timer = setTimeout(() => {
        rawSocket.destroy();
        done(Object.assign(new Error('SOCKS5 proxy connection timed out'), { code: 'UND_ERR_CONNECT_TIMEOUT' }), null);
      }, connectTimeout);
      timer.unref?.();

      rawSocket.once('error', err => done(err, null));
      rawSocket.once('connect', async () => {
        try {
          await socks5Handshake(rawSocket, { host: targetHost, port: targetPort, username, password });
          if (options.protocol === 'https:') {
            const tlsSocket = tls.connect({
              socket: rawSocket,
              servername: options.servername || (net.isIP(targetHost) ? undefined : targetHost),
              rejectUnauthorized: options.rejectUnauthorized !== false,
            });
            tlsSocket.once('error', err => done(err, null));
            tlsSocket.once('secureConnect', () => done(null, tlsSocket));
          } else {
            done(null, rawSocket);
          }
        } catch (err) {
          rawSocket.destroy();
          done(err, null);
        }
      });
    },
  });
}
