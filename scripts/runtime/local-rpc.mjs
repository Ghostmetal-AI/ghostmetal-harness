import http from 'node:http';

/** Keep transport diagnostics useful without retaining request bodies, URLs or headers. */
export function transportEvidence(error) {
  const frames = [];
  for (let current = error, depth = 0; current && depth < 5; current = current.cause, depth++) {
    const frame = { depth };
    if (['Error', 'TypeError', 'RangeError', 'AbortError', 'TimeoutError', 'LocalRpcError'].includes(current.name)) frame.name = current.name;
    if (typeof current.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(current.code)) frame.code = current.code;
    if (['connect', 'read', 'write', 'getaddrinfo'].includes(current.syscall)) frame.syscall = current.syscall;
    if (Object.keys(frame).length > 1) frames.push(frame);
  }
  return frames;
}

export class LocalRpcError extends Error {
  constructor(code, { statusCode, error } = {}) {
    super(code);
    this.name = 'LocalRpcError';
    this.code = code;
    if (statusCode !== undefined) this.statusCode = statusCode;
    this.transport = transportEvidence(error);
  }
}

/**
 * One local control request with one absolute deadline covering connect,
 * headers and body. node:http has no fetch/Undici implicit headers deadline.
 * There are no retries or redirects; callers must not replay a failed mutation.
 */
export function requestLocalJson(address, { json, headers = {}, deadlineMs = 5000,
  maxResponseBytes = 8 * 1024 * 1024, signal } = {}) {
  let url;
  try { url = new URL(address); } catch { throw new LocalRpcError('LOCAL_RPC_INVALID_ADDRESS'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || url.username || url.password) {
    throw new LocalRpcError('LOCAL_RPC_LOOPBACK_REQUIRED');
  }
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 3600000) throw new LocalRpcError('LOCAL_RPC_INVALID_DEADLINE');
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1) throw new LocalRpcError('LOCAL_RPC_INVALID_LIMIT');
  if (signal?.aborted) return Promise.reject(new LocalRpcError('LOCAL_RPC_ABORTED', { error: signal.reason }));
  let body;
  try { body = Buffer.from(JSON.stringify(json ?? {})); } catch { throw new LocalRpcError('LOCAL_RPC_INVALID_BODY'); }
  return new Promise((resolve, reject) => {
    let settled = false, timer, request, response;
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    const fail = error => {
      if (settled) return;
      settled = true; cleanup(); response?.destroy(); request?.destroy(); reject(error);
    };
    const abort = () => fail(new LocalRpcError('LOCAL_RPC_ABORTED', { error: signal.reason }));
    timer = setTimeout(() => fail(new LocalRpcError('LOCAL_RPC_DEADLINE_EXCEEDED')), deadlineMs);
    signal?.addEventListener('abort', abort, { once: true });
    try {
    request = http.request(url, { method: 'POST', agent: false,
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': body.length } }, incoming => {
      response = incoming;
      if (settled) { incoming.destroy(); return; }
      if (incoming.statusCode < 200 || incoming.statusCode >= 300) {
        fail(new LocalRpcError('LOCAL_RPC_HTTP_STATUS', { statusCode: incoming.statusCode })); return;
      }
      let bytes = 0; const chunks = [];
      incoming.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > maxResponseBytes) { fail(new LocalRpcError('LOCAL_RPC_RESPONSE_TOO_LARGE')); return; }
        chunks.push(chunk);
      });
      incoming.on('error', error => fail(new LocalRpcError('LOCAL_RPC_TRANSPORT', { error })));
      incoming.on('end', () => {
        if (settled) return;
        let value;
        try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { fail(new LocalRpcError('LOCAL_RPC_INVALID_JSON')); return; }
        settled = true; cleanup(); resolve(value);
      });
    });
    request.on('error', error => fail(new LocalRpcError('LOCAL_RPC_TRANSPORT', { error })));
    request.end(body);
    } catch (error) { fail(new LocalRpcError('LOCAL_RPC_TRANSPORT', { error })); }
  });
}
