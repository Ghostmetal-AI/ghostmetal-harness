import { randomUUID } from 'node:crypto';

export const ACCOUNT_URL = 'https://api.ghostmetal.io/v1/account';
export const DEVICE_CODE_URL = 'https://api.ghostmetal.io/v1/device/code';
export const DEVICE_TOKEN_URL = 'https://api.ghostmetal.io/v1/device/token';
const DEVICE_CLIENTS = ['desktop-harness', 'chrome-agent'];
const KEY_PATTERN = /^gm1_[A-Za-z0-9_-]{10,4092}$/;
const USER_CODE_PATTERN = /^[A-Z]{4}-[A-Z]{4}$/;
const VERIFY_URL_PATTERN = /^https:\/\/ghostmetal\.io\/link\?code=[A-Z]{4}-[A-Z]{4}$/;

const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const text = v => typeof v === 'string' ? v.slice(0, 200) : null;

async function readBoundedJson(response, maxBytes = 65536) {
  let bytes = 0, chunks = [];
  if (response.body) {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new Error('BAD_RESPONSE');
      chunks.push(chunk);
    }
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function normalizeAccount(v) {
  if (v?.object !== 'account' || v.state !== 'authenticated' || !text(v.account_id)) throw new Error('BAD_RESPONSE');
  const b = v.balance ?? {}, u = v.usage ?? {}, a = v.access ?? {}, s = v.subscription ?? {};
  return { accountId: text(v.account_id), access: {
    apiAccess: typeof a.api_access === 'boolean' ? a.api_access : null,
    canStartRequest: typeof a.can_start_request === 'boolean' ? a.can_start_request : null,
    reason: text(a.reason)
  }, balance: { unit: text(b.unit), credits: num(b.credits), available: num(b.available), reserved: num(b.reserved),
    frozen: num(b.frozen), computeAllowance: num(b.compute_allowance), usdPerCredit: num(b.usd_per_credit) },
  usage: { requests: num(u.requests), tokensIn: num(u.tokens_in), tokensOut: num(u.tokens_out), tokensCached: num(u.tokens_cached) },
  subscription: { state: text(s.state), plan: text(s.plan), expiresAt: num(s.expires_at) } };
}

export async function fetchAccount(key, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  try {
    const response = await fetchImpl(ACCOUNT_URL, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) { await response.body?.cancel(); throw new Error(response.status === 401 || response.status === 403 ? 'INVALID_KEY' : 'SERVICE_UNAVAILABLE'); }
    return normalizeAccount(await readBoundedJson(response, 65536));
  } catch (error) {
    throw new Error(['INVALID_KEY','SERVICE_UNAVAILABLE','BAD_RESPONSE'].includes(error.message) ? error.message : 'NETWORK_ERROR');
  }
}

export async function requestDeviceCode({ fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  for (let i = 0; i < DEVICE_CLIENTS.length; i++) {
    const client = DEVICE_CLIENTS[i];
    try {
      const response = await fetchImpl(DEVICE_CODE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ client }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 400 && i < DEVICE_CLIENTS.length - 1) {
        let bodyText = '';
        try { bodyText = JSON.stringify(await readBoundedJson(response, 4096)); } catch {}
        if (/unknown client/i.test(bodyText)) continue;
        throw new Error('BAD_RESPONSE');
      }
      if (response.status === 429) { await response.body?.cancel(); throw new Error('RATE_LIMITED'); }
      if (!response.ok) { await response.body?.cancel(); throw new Error('SERVICE_UNAVAILABLE'); }
      const data = await readBoundedJson(response, 16384);
      const deviceCode = typeof data?.device_code === 'string' && data.device_code.length >= 16 && data.device_code.length <= 256 ? data.device_code : '';
      const userCode = typeof data?.user_code === 'string' && USER_CODE_PATTERN.test(data.user_code) ? data.user_code : '';
      const verificationUrl = typeof data?.verification_uri_complete === 'string' && VERIFY_URL_PATTERN.test(data.verification_uri_complete) ? data.verification_uri_complete : '';
      const expiresIn = num(data?.expires_in);
      const interval = num(data?.interval);
      if (!deviceCode || !userCode || !verificationUrl || !expiresIn || !interval) throw new Error('BAD_RESPONSE');
      return { deviceCode, userCode, verificationUrl, expiresIn: Math.min(expiresIn, 1800), interval: Math.max(3, Math.min(interval, 60)) };
    } catch (error) {
      throw new Error(['RATE_LIMITED', 'SERVICE_UNAVAILABLE', 'BAD_RESPONSE'].includes(error.message) ? error.message : 'NETWORK_ERROR');
    }
  }
  throw new Error('SERVICE_UNAVAILABLE');
}

export async function pollDeviceToken(deviceCode, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  try {
    const response = await fetchImpl(DEVICE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ device_code: deviceCode }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await readBoundedJson(response, 16384);
    if (response.ok) {
      const apiKey = typeof data?.api_key === 'string' ? data.api_key.trim() : '';
      if (!KEY_PATTERN.test(apiKey)) throw new Error('BAD_RESPONSE');
      return { status: 'approved', apiKey, email: text(data.email), name: text(data.name) };
    }
    const err = typeof data?.error === 'string' ? data.error : '';
    const detail = text(data?.detail);
    if (err === 'authorization_pending') return { status: 'pending' };
    if (err === 'slow_down') return { status: 'slow_down', interval: Math.max(5, Math.min(num(data?.interval) ?? 10, 60)) };
    if (err === 'access_denied') return { status: 'denied', detail };
    if (err === 'expired_token') return { status: 'expired', detail };
    if (err === 'invalid_grant') return { status: 'invalid', detail };
    throw new Error(response.status >= 500 ? 'SERVICE_UNAVAILABLE' : 'BAD_RESPONSE');
  } catch (error) {
    throw new Error(['SERVICE_UNAVAILABLE', 'BAD_RESPONSE'].includes(error.message) ? error.message : 'NETWORK_ERROR');
  }
}

export class AccountCore {
  #key; #tail = Promise.resolve(); #refresh; #generation = 0; #store; #request; #onKey;
  #deviceRequest; #devicePoll; #deviceLogin = null;
  constructor({ store, request = fetchAccount, onKey = () => {}, busy = () => false,
    deviceRequest = requestDeviceCode, devicePoll = pollDeviceToken }) {
    this.#store = store; this.#request = request; this.#onKey = onKey; this.busy = busy;
    this.#deviceRequest = deviceRequest; this.#devicePoll = devicePoll;
    this.state = { status: 'loading', hasKey: false, account: null, checkedAt: null, stale: false, error: null };
    this.ready = this.#load();
  }
  async #load() {
    try { this.#key = await this.#store.read(); this.#onKey(this.#key); this.state = { ...this.state, status: this.#key ? 'unverified' : 'signed-out', hasKey: !!this.#key }; }
    catch { this.#key = undefined; this.#onKey(undefined); this.state = { ...this.state, status: 'signed-out', error: 'STORE_UNAVAILABLE' }; }
  }
  snapshot() { return structuredClone(this.state); }
  async credential() { await this.ready; return this.#key; }
  #exclusive(fn) { const job = this.#tail.catch(() => {}).then(fn); this.#tail = job; return job; }
  async login(candidate) {
    return this.#exclusive(async () => {
      await this.ready;
      if (this.busy()) throw new Error('BUSY');
      const key = typeof candidate === 'string' ? candidate.trim() : '';
      if (!KEY_PATTERN.test(key)) throw new Error('INVALID_KEY');
      const account = await this.#request(key);
      if (this.busy()) throw new Error('BUSY');
      try { await this.#store.write(key); } catch { throw new Error('STORE_UNAVAILABLE'); }
      this.#deviceLogin = null;
      this.#generation++; this.#key = key; this.#onKey(key);
      this.state = { status: 'ready', hasKey: true, account, checkedAt: new Date().toISOString(), stale: false, error: null };
      return this.snapshot();
    });
  }
  async logout() {
    return this.#exclusive(async () => {
      await this.ready; if (this.busy()) throw new Error('BUSY');
      try { await this.#store.remove(); } catch { throw new Error('STORE_UNAVAILABLE'); }
      this.#deviceLogin = null;
      this.#generation++; this.#key = undefined; this.#onKey(undefined);
      this.state = { status: 'signed-out', hasKey: false, account: null, checkedAt: null, stale: false, error: null };
      return this.snapshot();
    });
  }
  async startBrowserLogin() {
    await this.ready;
    if (this.busy()) throw new Error('BUSY');
    const code = await this.#deviceRequest();
    const session = {
      sessionId: randomUUID(),
      deviceCode: code.deviceCode,
      userCode: code.userCode,
      verificationUrl: code.verificationUrl,
      expiresAt: Date.now() + code.expiresIn * 1000,
      interval: code.interval,
    };
    this.#deviceLogin = session;
    return {
      status: 'pending',
      sessionId: session.sessionId,
      userCode: session.userCode,
      verificationUrl: session.verificationUrl,
      expiresAt: session.expiresAt,
      interval: session.interval,
    };
  }
  async pollBrowserLogin(sessionId) {
    await this.ready;
    const active = this.#deviceLogin;
    if (!active || active.sessionId !== sessionId) return { status: 'cancelled' };
    if (Date.now() >= active.expiresAt) {
      this.#deviceLogin = null;
      return { status: 'expired' };
    }
    const result = await this.#devicePoll(active.deviceCode);
    if (this.#deviceLogin !== active) return { status: 'cancelled' };
    if (result.status === 'pending') {
      return { status: 'pending', sessionId: active.sessionId, userCode: active.userCode, verificationUrl: active.verificationUrl, expiresAt: active.expiresAt, interval: active.interval };
    }
    if (result.status === 'slow_down') {
      active.interval = result.interval;
      return { status: 'pending', sessionId: active.sessionId, userCode: active.userCode, verificationUrl: active.verificationUrl, expiresAt: active.expiresAt, interval: active.interval };
    }
    if (result.status === 'approved') {
      this.#deviceLogin = null;
      const account = await this.login(result.apiKey);
      return { status: 'approved', account };
    }
    this.#deviceLogin = null;
    return { status: result.status, detail: result.detail ?? null };
  }
  cancelBrowserLogin() {
    this.#deviceLogin = null;
    return { status: 'cancelled' };
  }
  async refresh() {
    await this.ready;
    if (!this.#key) return this.snapshot();
    const generation = this.#generation;
    if (this.#refresh?.generation === generation) return this.#refresh.promise;
    const key = this.#key;
    const promise = (async () => {
      try {
        const account = await this.#request(key);
        if (generation === this.#generation) this.state = { status: 'ready', hasKey: true, account, checkedAt: new Date().toISOString(), stale: false, error: null };
      } catch (error) {
        if (generation === this.#generation) this.state = { ...this.state, status: error.message === 'INVALID_KEY' ? 'invalid-key' : 'unavailable', stale: !!this.state.account,
          error: ['INVALID_KEY','BAD_RESPONSE','SERVICE_UNAVAILABLE'].includes(error.message) ? error.message : 'NETWORK_ERROR' };
      }
      return this.snapshot();
    })();
    this.#refresh = { generation, promise };
    try { return await promise; } finally { if (this.#refresh?.promise === promise) this.#refresh = undefined; }
  }
}
