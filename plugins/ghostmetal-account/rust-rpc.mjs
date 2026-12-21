const DEFAULT_TIMEOUT_MS = 15000;

function readOverrideField(override, keys) {
  if (!override || typeof override !== 'object') return undefined;
  for (const key of keys) {
    if (typeof override[key] === 'string' && override[key].trim()) {
      return override[key].trim();
    }
  }
  return undefined;
}

export function resolveRustRpcConfig(override) {
  if (override === false) return null;

  const rawUrl = readOverrideField(override, ['url', 'rpcUrl'])
    ?? (typeof process.env.GM_RUST_RPC_URL === 'string' ? process.env.GM_RUST_RPC_URL.trim() : '');
  const rawToken = readOverrideField(override, ['token', 'rpcToken'])
    ?? (typeof process.env.GM_RUST_RPC_TOKEN === 'string' ? process.env.GM_RUST_RPC_TOKEN.trim() : '');

  if (!rawUrl || !rawToken) return null;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return {
    url: `${parsed.origin}${normalizedPath}`,
    token: rawToken,
  };
}

export function isRustRpcAvailable(override) {
  return resolveRustRpcConfig(override) !== null;
}

function buildRpcUrl(baseUrl, endpoint) {
  const pathPart = String(endpoint ?? '').startsWith('/')
    ? String(endpoint ?? '')
    : `/${String(endpoint ?? '')}`;
  return `${baseUrl}${pathPart}`;
}

function extractRpcError(status, text, parsed) {
  const errObj = parsed && typeof parsed === 'object'
    ? (parsed.error && typeof parsed.error === 'object' ? parsed.error : parsed)
    : null;
  const code = (typeof errObj?.code === 'string' && errObj.code)
    || (typeof parsed?.code === 'string' && parsed.code)
    || `HTTP_${status}`;
  const message = (typeof errObj?.message === 'string' && errObj.message)
    || (typeof parsed?.error === 'string' && parsed.error)
    || (text.trim() ? text.trim().slice(0, 300) : `Rust RPC request failed (${status})`);
  return Object.assign(new Error(message), { code, status });
}

export async function callRustRpc(
  endpoint,
  body,
  { method = 'POST', signal, timeoutMs = DEFAULT_TIMEOUT_MS, rpc } = {},
) {
  const cfg = resolveRustRpcConfig(rpc);
  if (!cfg) {
    throw Object.assign(new Error('Rust RPC bridge is not configured'), { code: 'RUST_RPC_UNAVAILABLE' });
  }

  signal?.throwIfAborted?.();
  const timeoutSignal = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
  const effectiveSignal = signal && timeoutSignal
    ? AbortSignal.any([signal, timeoutSignal])
    : (signal ?? timeoutSignal);

  const upperMethod = String(method || 'POST').toUpperCase();
  const hasJsonBody = body !== undefined && upperMethod !== 'GET' && upperMethod !== 'HEAD';
  const headers = {
    Authorization: `Bearer ${cfg.token}`,
    ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
  };

  const res = await fetch(buildRpcUrl(cfg.url, endpoint), {
    method: upperMethod,
    headers,
    ...(hasJsonBody ? { body: JSON.stringify(body) } : {}),
    ...(effectiveSignal ? { signal: effectiveSignal } : {}),
  });

  const text = await res.text();
  let parsed;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }

  if (!res.ok) {
    throw extractRpcError(res.status, text, parsed);
  }

  return parsed !== undefined ? parsed : (text || null);
}

export async function streamRustTransport(request, { signal, rpc } = {}) {
  const cfg = resolveRustRpcConfig(rpc);
  if (!cfg) {
    throw Object.assign(new Error('Rust RPC bridge is not configured'), { code: 'RUST_RPC_UNAVAILABLE' });
  }

  signal?.throwIfAborted?.();
  const res = await fetch(buildRpcUrl(cfg.url, '/rpc/transport/chat-stream'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let parsed;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }
    throw extractRpcError(res.status, text, parsed);
  }

  return res;
}
