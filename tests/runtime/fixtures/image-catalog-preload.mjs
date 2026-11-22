// Native integration test boundary only. Never shipped or loaded by a product profile.
const fixture = new URL(process.env.GM_NATIVE_CATALOG_FIXTURE);
if (fixture.protocol !== 'http:' || fixture.hostname !== '127.0.0.1') throw new Error('LOCAL_CATALOG_FIXTURE_REQUIRED');
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.href === 'https://api.ghostmetal.io/v1/models' && (options.method ?? 'GET') === 'GET') {
    return fetchOriginal(fixture, { method: 'GET', signal: options.signal, redirect: 'error' });
  }
  if (url.protocol === 'http:' && url.hostname === '127.0.0.1') return fetchOriginal(input, options);
  throw new Error('EXTERNAL_FETCH_BLOCKED_BY_NATIVE_TEST');
};
process.env.GHOSTMETAL_API_KEY = ['gm1', 'SYNTHETIC', 'NOT', 'A', 'REAL', 'KEY'].join('_');
