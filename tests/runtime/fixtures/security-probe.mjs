// Invoked only inside a verified isolated runtime; no external endpoint or key.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const root = path.resolve(process.argv[2]);
const requireMcp = createRequire(path.join(root, 'node_modules/@deepseek-ai/dsh-mcp-client/package.json'));
const { StreamableHTTPClientTransport } = await import(pathToFileURL(requireMcp.resolve('@modelcontextprotocol/client')).href);
const requireOffice = createRequire(path.join(root, 'node_modules/@deepseek-ai/libreoffice-kit/package.json'));
const { zipSync, unzipSync, strToU8 } = requireOffice('fflate');
const valid = zipSync({ 'fixture.txt': strToU8('synthetic fixture') });
assert.equal(Buffer.from(unzipSync(valid)['fixture.txt']).toString(), 'synthetic fixture');
// A genuine ZIP64 directory declares a sentinel size but omits its required
// ZIP64 extra field. Merely changing the size in an ordinary ZIP is not enough.
const normal = Buffer.from(valid), end = normal.length - 22, central = normal.readUInt32LE(end + 16);
const zip64 = Buffer.alloc(56), locator = Buffer.alloc(20);
zip64.writeUInt32LE(0x06064b50, 0); zip64.writeBigUInt64LE(44n, 4);
zip64.writeBigUInt64LE(1n, 24); zip64.writeBigUInt64LE(1n, 32);
zip64.writeBigUInt64LE(BigInt(normal.readUInt32LE(end + 12)), 40); zip64.writeBigUInt64LE(BigInt(central), 48);
locator.writeUInt32LE(0x07064b50, 0); locator.writeBigUInt64LE(BigInt(end), 8); locator.writeUInt32LE(1, 16);
const malformed = Buffer.concat([normal.subarray(0, end), zip64, locator, normal.subarray(end)]);
malformed.writeUInt32LE(0xffffffff, central + 20);
assert.throws(() => unzipSync(malformed));
let targetRequests = 0, originRequests = 0;
const target = http.createServer((_request, response) => { targetRequests++; response.writeHead(200); response.end('{}'); });
const listen = server => new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
let origin, transport;
try {
  await listen(target);
  origin = http.createServer((_request, response) => { originRequests++; response.writeHead(307, { Location: `http://127.0.0.1:${target.address().port}/target` }); response.end(); });
  await listen(origin);
  transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${origin.address().port}/mcp`), { requestInit: { headers: { 'X-Test-Value': 'synthetic' } } });
  await transport.start();
  await assert.rejects(transport.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'gm-test', version: '1' } } }));
  assert(originRequests > 0); assert.equal(targetRequests, 0);
  console.log(JSON.stringify({ zipRoundtrip: true, malformedZipRejected: true, mcpCrossOriginRedirectBlocked: true, targetRequests, externalRequests: 0 }));
} finally {
  await transport?.close();
  for (const server of [origin, target]) if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
