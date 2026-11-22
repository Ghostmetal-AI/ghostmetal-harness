export const ACCOUNT_URL = 'https://api.ghostmetal.io/v1/account';
const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const text = v => typeof v === 'string' ? v.slice(0, 200) : null;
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
    let bytes = 0, chunks = [];
    for await (const chunk of response.body) { bytes += chunk.length; if (bytes > 65536) throw new Error('BAD_RESPONSE'); chunks.push(chunk); }
    return normalizeAccount(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch (error) {
    throw new Error(['INVALID_KEY','SERVICE_UNAVAILABLE','BAD_RESPONSE'].includes(error.message) ? error.message : 'NETWORK_ERROR');
  }
}
export class AccountCore {
  #key; #tail = Promise.resolve(); #refresh; #generation = 0; #store; #request; #onKey;
  constructor({ store, request = fetchAccount, onKey = () => {}, busy = () => false }) {
    this.#store = store; this.#request = request; this.#onKey = onKey; this.busy = busy;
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
      if (!/^gm1_[A-Za-z0-9_-]{10,4092}$/.test(key)) throw new Error('INVALID_KEY');
      const account = await this.#request(key);
      if (this.busy()) throw new Error('BUSY');
      try { await this.#store.write(key); } catch { throw new Error('STORE_UNAVAILABLE'); }
      this.#generation++; this.#key = key; this.#onKey(key);
      this.state = { status: 'ready', hasKey: true, account, checkedAt: new Date().toISOString(), stale: false, error: null };
      return this.snapshot();
    });
  }
  async logout() {
    return this.#exclusive(async () => {
      await this.ready; if (this.busy()) throw new Error('BUSY');
      try { await this.#store.remove(); } catch { throw new Error('STORE_UNAVAILABLE'); }
      this.#generation++; this.#key = undefined; this.#onKey(undefined);
      this.state = { status: 'signed-out', hasKey: false, account: null, checkedAt: null, stale: false, error: null };
      return this.snapshot();
    });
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
