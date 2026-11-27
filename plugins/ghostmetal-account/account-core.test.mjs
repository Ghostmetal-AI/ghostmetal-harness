import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AccountCore, normalizeAccount, fetchAccount, requestDeviceCode, pollDeviceToken, ACCOUNT_URL, DEVICE_CODE_URL, DEVICE_TOKEN_URL } from './account-core.mjs';
import { secureStore } from './secure-store.mjs';
const A = 'gm1_test_key_AAAAAAAAAAA', B = 'gm1_test_key_BBBBBBBBBBB';
const wire = { object: 'account', state: 'authenticated', account_id: 'acct_test', balance: { unit: 'credits', credits: 20, available: 18 }, usage: { requests: 3, tokens_in: 1000, tokens_out: 20, tokens_cached: 800 }, access: { api_access: true, can_start_request: true }, subscription: { state: 'none' } };
const account = normalizeAccount(wire);
function fixture(options = {}) {
  let value = A;
  const store = { read: async () => value, write: async key => { value = key; }, remove: async () => { value = undefined; } };
  return new AccountCore({ store, request: async () => account, ...options });
}
test('maps actual server contract without adding cached tokens', () => { assert.equal(account.usage.tokensIn, 1000); assert.equal(account.usage.tokensCached, 800); assert.equal(account.balance.reserved, null); assert.equal(account.subscription.state, 'none'); });
test('unknown values are never reported as zero or access granted', () => { const v = normalizeAccount({ object: 'account', state: 'authenticated', account_id: 'acct' }); assert.equal(v.balance.available, null); assert.equal(v.access.canStartRequest, null); assert.equal(v.usage.requests, null); });
test('rejects wrong authentication schema', () => { assert.throws(() => normalizeAccount({ ...wire, state: 'guest' }), /BAD_RESPONSE/); });
test('fetch uses fixed HTTPS endpoint and refuses redirects', async () => { const v = await fetchAccount(A, { fetchImpl: async (url, opts) => { assert.equal(url, ACCOUNT_URL); assert.equal(opts.redirect, 'error'); assert.equal(opts.headers.Authorization, 'Bearer ' + A); assert.ok(opts.signal); return new Response(JSON.stringify(wire)); } }); assert.deepEqual(v, account); });
test('auth failure hides raw server body and key', async () => { await assert.rejects(fetchAccount(A, { fetchImpl: async () => new Response(A, { status: 401 }) }), /^Error: INVALID_KEY$/); });
test('network errors hide raw secrets', async () => { await assert.rejects(fetchAccount(A, { fetchImpl: async () => { throw new Error(A); } }), /^Error: NETWORK_ERROR$/); });
test('bounds account response bytes', async () => { await assert.rejects(fetchAccount(A, { fetchImpl: async () => new Response('x'.repeat(70000)) }), /BAD_RESPONSE/); });
test('failed candidate leaves existing key and state intact', async () => { const c = fixture({ request: async k => { if (k === B) throw new Error('INVALID_KEY'); return account; } }); await c.refresh(); const before = c.snapshot(); await assert.rejects(c.login(B), /INVALID_KEY/); assert.equal(await c.credential(), A); assert.deepEqual(c.snapshot(), before); assert.ok(!JSON.stringify(before).includes(A)); });
test('failed storage does not replace active key', async () => { const c = fixture({ store: { read: async () => A, write: async () => { throw new Error('disk'); } } }); await assert.rejects(c.login(B), /STORE_UNAVAILABLE/); assert.equal(await c.credential(), A); });
test('replacement is reflected on next credential resolution', async () => { const seen = []; const c = fixture({ onKey: k => seen.push(k) }); await c.login(B); assert.equal(await c.credential(), B); assert.equal(seen.at(-1), B); });
test('logout clears only the credential and account state', async () => { const c = fixture(); await c.refresh(); await c.logout(); assert.equal(await c.credential(), undefined); assert.deepEqual(c.snapshot(), { status: 'signed-out', hasKey: false, account: null, checkedAt: null, stale: false, error: null }); });
test('late refresh cannot resurrect a logged-out account', async () => { let release; const c = fixture({ request: () => new Promise(r => { release = r; }) }); const pending = c.refresh(); await c.ready; await new Promise(r => setImmediate(r)); await c.logout(); release(account); await pending; assert.equal(c.snapshot().hasKey, false); assert.equal(c.snapshot().account, null); });
test('late refresh cannot overwrite replacement identity', async () => { let release; const c = fixture({ request: k => k === A ? new Promise(r => { release = r; }) : Promise.resolve({ ...account, accountId: 'new' }) }); const pending = c.refresh(); await c.ready; await new Promise(r => setImmediate(r)); await c.login(B); release(account); await pending; assert.equal(c.snapshot().account.accountId, 'new'); });
test('concurrent refresh is deduplicated', async () => { let calls = 0; const c = fixture({ request: async () => { calls++; await new Promise(r => setTimeout(r, 20)); return account; } }); await Promise.all([c.refresh(), c.refresh(), c.refresh()]); assert.equal(calls, 1); });
test('outage retains explicitly stale last-known data', async () => { let fail = false; const c = fixture({ request: async () => { if (fail) throw new Error('network'); return account; } }); await c.refresh(); fail = true; await c.refresh(); assert.equal(c.snapshot().stale, true); assert.deepEqual(c.snapshot().account, account); assert.equal(c.snapshot().status, 'unavailable'); });
test('mutations refuse to interrupt an active model stream', async () => { const c = fixture({ busy: () => true }); await assert.rejects(c.login(B), /BUSY/); await assert.rejects(c.logout(), /BUSY/); assert.equal(await c.credential(), A); });

test('requestDeviceCode falls back from desktop-harness to chrome-agent on 400 unknown client and enforces ghostmetal.io origin', async () => {
  const seen = [];
  const res = await requestDeviceCode({
    fetchImpl: async (url, opts) => {
      assert.equal(url, DEVICE_CODE_URL);
      assert.equal(opts.redirect, 'error');
      const body = JSON.parse(opts.body);
      seen.push(body.client);
      if (body.client === 'desktop-harness') return new Response(JSON.stringify({ detail: 'unknown client' }), { status: 400 });
      return Response.json({
        device_code: 'dc_secret_1234567890',
        user_code: 'ABCD-EFGH',
        verification_uri: 'https://ghostmetal.io/link',
        verification_uri_complete: 'https://ghostmetal.io/link?code=ABCD-EFGH',
        expires_in: 600,
        interval: 5,
      });
    },
  });
  assert.deepEqual(seen, ['desktop-harness', 'chrome-agent']);
  assert.equal(res.deviceCode, 'dc_secret_1234567890');
  assert.equal(res.userCode, 'ABCD-EFGH');
  assert.equal(res.verificationUrl, 'https://ghostmetal.io/link?code=ABCD-EFGH');
  assert.equal(res.interval, 5);

  await assert.rejects(requestDeviceCode({
    fetchImpl: async () => Response.json({
      device_code: 'dc_evil',
      user_code: 'ABCD-EFGH',
      verification_uri_complete: 'https://evil.example/link?code=ABCD-EFGH',
      expires_in: 600,
      interval: 5,
    }),
  }), /BAD_RESPONSE/);
});

test('browser login polls pending/slow_down/approved without exposing deviceCode or apiKey and saves key via AccountCore.login', async () => {
  let savedKey;
  const store = { read: async () => savedKey, write: async k => { savedKey = k; }, remove: async () => { savedKey = undefined; } };
  let pollCount = 0;
  const c = new AccountCore({
    store,
    request: async k => { assert.equal(k, B); return account; },
    deviceRequest: async () => ({
      deviceCode: 'dc_secret_never_leak',
      userCode: 'WXYZ-1234',
      verificationUrl: 'https://ghostmetal.io/link?code=WXYZ-1234',
      expiresIn: 600,
      interval: 5,
    }),
    devicePoll: async code => {
      assert.equal(code, 'dc_secret_never_leak');
      pollCount++;
      if (pollCount === 1) return { status: 'pending' };
      if (pollCount === 2) return { status: 'slow_down', interval: 10 };
      return { status: 'approved', apiKey: B };
    },
  });
  const started = await c.startBrowserLogin();
  assert.equal(started.userCode, 'WXYZ-1234');
  assert.equal(started.verificationUrl, 'https://ghostmetal.io/link?code=WXYZ-1234');
  assert.ok(!JSON.stringify(started).includes('dc_secret_never_leak'), 'deviceCode must never leave host');

  const p1 = await c.pollBrowserLogin(started.sessionId);
  assert.equal(p1.status, 'pending');
  assert.equal(p1.interval, 5);

  const p2 = await c.pollBrowserLogin(started.sessionId);
  assert.equal(p2.status, 'pending');
  assert.equal(p2.interval, 10);

  const p3 = await c.pollBrowserLogin(started.sessionId);
  assert.equal(p3.status, 'approved');
  assert.equal(p3.account.status, 'ready');
  assert.equal(savedKey, B);
  assert.ok(!JSON.stringify(p3).includes(B), 'raw api_key must never appear in poll response');
  assert.ok(!JSON.stringify(p3).includes('dc_secret_never_leak'));

  // Re-polling a completed session returns cancelled
  const p4 = await c.pollBrowserLogin(started.sessionId);
  assert.equal(p4.status, 'cancelled');
});

test('browser login handles denied, expired, cancel, and busy states safely', async () => {
  const c = fixture({
    deviceRequest: async () => ({ deviceCode: 'dc_1', userCode: 'AAAA-BBBB', verificationUrl: 'https://ghostmetal.io/link?code=AAAA-BBBB', expiresIn: 600, interval: 5 }),
    devicePoll: async () => ({ status: 'denied' }),
  });
  const s1 = await c.startBrowserLogin();
  assert.equal((await c.pollBrowserLogin(s1.sessionId)).status, 'denied');
  assert.equal((await c.pollBrowserLogin(s1.sessionId)).status, 'cancelled');

  const s2 = await c.startBrowserLogin();
  c.cancelBrowserLogin();
  assert.equal((await c.pollBrowserLogin(s2.sessionId)).status, 'cancelled');

  const busyCore = fixture({ busy: () => true });
  await assert.rejects(busyCore.startBrowserLogin(), /BUSY/);

  // pollDeviceToken wire protocol check
  const deniedWire = await pollDeviceToken('dc_test', {
    fetchImpl: async (url, opts) => {
      assert.equal(url, DEVICE_TOKEN_URL);
      assert.equal(opts.redirect, 'error');
      return new Response(JSON.stringify({ error: 'access_denied' }), { status: 400 });
    },
  });
  assert.deepEqual(deniedWire, { status: 'denied', detail: null });
});
