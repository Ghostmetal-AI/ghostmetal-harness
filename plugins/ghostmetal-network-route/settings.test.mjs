import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { Context } from '@deepseek-ai/cordis';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { ProxySettingsStore, buildCustomProxyUrl, normalizeProxySettings } from './settings.mjs';
import { resolvePolicy, proxyFor, parseScutilProxy } from './index.v2.mjs';
import { socks5Handshake } from './socks5.mjs';
import { registerNetworkSettings } from './settings-service.js';

test('ProxySettingsStore defaults to system mode, persists updates and redacts password', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-proxy-settings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'network-proxy.json');

  const store = new ProxySettingsStore(file);
  assert.equal(store.get().mode, 'system');
  assert.equal(store.publicView().hasPassword, false);

  assert.throws(() => store.update({ mode: 'custom', protocol: 'http', host: 'bad host', port: '8080' }), /INVALID_PROXY_HOST|valid proxy host/i);
  assert.throws(() => store.update({ mode: 'custom', protocol: 'http', host: '127.0.0.1', port: '99999' }), /valid proxy port/i);

  store.update({ mode: 'custom', protocol: 'socks5h', host: '127.0.0.1', port: '1080', username: 'alice', password: 'synthetic-pass-value', bypass: '*.internal' });
  const pub = store.publicView();
  assert.equal(pub.mode, 'custom');
  assert.equal(pub.protocol, 'socks5h');
  assert.equal(pub.hasPassword, true);
  assert.equal(pub.password, undefined);
  assert(!JSON.stringify(pub).includes('synthetic-pass-value'));

  // Reloading from disk preserves saved password across partial updates unless clearPassword is true.
  const reloaded = new ProxySettingsStore(file);
  reloaded.update({ mode: 'custom', protocol: 'socks5h', host: '127.0.0.1', port: '1081', username: 'alice', password: '' });
  assert.equal(reloaded.get().password, 'synthetic-pass-value');
  assert.equal(buildCustomProxyUrl(reloaded.get()), 'socks5h://alice:synthetic-pass-value@127.0.0.1:1081');

  reloaded.update({ clearPassword: true });
  assert.equal(reloaded.get().password, '');
  assert.equal(reloaded.publicView().hasPassword, false);
});

test('resolvePolicy and proxyFor honor system, direct, and custom HTTP/HTTPS/SOCKS5 modes', () => {
  const winSys = { ProxyEnable: 1, ProxyServer: '127.0.0.1:8888', ProxyOverride: 'localhost' };

  // system (default) -> uses Windows proxy
  const sysPol = resolvePolicy(winSys, {}, normalizeProxySettings({ mode: 'system' }));
  assert.equal(sysPol.mode, 'windows_proxy');
  assert.equal(proxyFor(sysPol, 'https://api.ghostmetal.io/v1/models', ['*']), 'http://127.0.0.1:8888/');

  // direct -> bypasses Windows and env proxy
  const dirPol = resolvePolicy(winSys, { HTTPS_PROXY: 'http://127.0.0.1:9999' }, normalizeProxySettings({ mode: 'direct' }));
  assert.equal(dirPol.mode, 'user_direct');
  assert.equal(proxyFor(dirPol, 'https://api.ghostmetal.io/v1/models', ['*']), null);

  // custom socks5h -> routes external hosts, keeps loopback and bypass list direct
  const custPol = resolvePolicy(winSys, {}, normalizeProxySettings({ mode: 'custom', protocol: 'socks5h', host: '127.0.0.1', port: '1080', bypass: '*.corp.local' }));
  assert.equal(custPol.mode, 'user_custom');
  assert.equal(proxyFor(custPol, 'https://api.ghostmetal.io/v1/chat/completions', ['*']), 'socks5h://127.0.0.1:1080');
  assert.equal(proxyFor(custPol, 'https://app.corp.local/status', ['*']), null);
  assert.equal(proxyFor(custPol, 'http://127.0.0.1:3080/api', ['*']), null);
});

test('socks5Handshake performs RFC 1928/1929 auth and remote-DNS CONNECT', async () => {
  const clientSide = new PassThrough();
  const serverSide = new PassThrough();
  const socket = {
    write: chunk => serverSide.write(chunk),
    read: size => clientSide.read(size),
    on: (ev, fn) => clientSide.on(ev, fn),
    once: (ev, fn) => clientSide.once(ev, fn),
    off: (ev, fn) => clientSide.off(ev, fn),
    unshift: chunk => clientSide.unshift(chunk),
  };

  const received = [];
  serverSide.on('data', chunk => {
    received.push(Buffer.from(chunk));
    if (received.length === 1) {
      // Greeting with username/password offered -> select 0x02
      assert.deepEqual(received[0], Buffer.from([0x05, 0x02, 0x00, 0x02]));
      clientSide.write(Buffer.from([0x05, 0x02]));
    } else if (received.length === 2) {
      // RFC 1929 subnegotiation -> accept 0x00
      assert.equal(received[1][0], 0x01);
      clientSide.write(Buffer.from([0x01, 0x00]));
    } else if (received.length === 3) {
      // CONNECT with ATYP=0x03 (remote domain DNS)
      assert.equal(received[2][0], 0x05);
      assert.equal(received[2][1], 0x01);
      assert.equal(received[2][3], 0x03);
      const hostLen = received[2][4];
      assert.equal(received[2].subarray(5, 5 + hostLen).toString('utf8'), 'api.ghostmetal.io');
      assert.equal(received[2].readUInt16BE(5 + hostLen), 443);
      clientSide.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0x04, 0x38]));
    }
  });

  await socks5Handshake(socket, { host: 'api.ghostmetal.io', port: 443, username: 'u', password: 'p' });
  assert.equal(received.length, 3);
});

test('gmNetworkSettings RPC enforces OWNER_REQUIRED for remote peers', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  ctx.provide('remoteAccess', { decide() { return { kind: 'allow' }; } });
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});

  let configured = null;
  const fakeRoute = {
    status: () => ({ mode: 'direct', settings: { mode: 'system' } }),
    configure: async args => { configured = args; return { mode: 'user_direct', settings: { mode: 'direct' } }; },
  };
  registerNetworkSettings(ctx, fakeRoute);

  const remotePeer = { id: 'remote-1', ctx, principal: { kind: 'fixture-remote' }, interactions: 'none', signal: new AbortController().signal };
  const ownerPeer = { ...remotePeer, id: 'owner-1', principal: { kind: 'owner' } };

  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'gmNetworkSettings', method: 'status', args: {}, peer: remotePeer }), /OWNER_REQUIRED/);
  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'gmNetworkSettings', method: 'configure', args: { args: { mode: 'direct' } }, peer: remotePeer }), /OWNER_REQUIRED/);
  assert.equal(configured, null);

  const st = await ctx.typertGateway.invoke({ namespace: 'gmNetworkSettings', method: 'status', args: {}, peer: ownerPeer });
  assert.equal(st.settings.mode, 'system');
  const updated = await ctx.typertGateway.invoke({ namespace: 'gmNetworkSettings', method: 'configure', args: { args: { mode: 'direct' } }, peer: ownerPeer });
  assert.equal(updated.mode, 'user_direct');
  assert.deepEqual(configured, { mode: 'direct' });
});

test('parseScutilProxy parses macOS HTTP, HTTPS, SOCKS proxies and ExceptionsList', () => {
  const sample = [
    '<dictionary> {',
    '  ExceptionsList : <array> {',
    '    0 : *.local',
    '    1 : 169.254/16',
    '  }',
    '  HTTPEnable : 1',
    '  HTTPPort : 8080',
    '  HTTPProxy : 127.0.0.1',
    '  HTTPSEnable : 1',
    '  HTTPSPort : 8443',
    '  HTTPSProxy : 127.0.0.1',
    '}',
  ].join('\n');
  const parsed = parseScutilProxy(sample);
  assert.equal(parsed.ProxyEnable, 1);
  assert.equal(parsed.ProxyServer, 'http=127.0.0.1:8080;https=127.0.0.1:8443');
  assert.equal(parsed.ProxyOverride, '*.local;169.254/16');
  const policy = resolvePolicy(parsed, {});
  assert.equal(policy.mode, 'windows_proxy');
  assert.equal(proxyFor(policy, 'https://api.ghostmetal.io/v1/models', ['*']), 'http://127.0.0.1:8443/');
  assert.equal(proxyFor(policy, 'https://printer.local/status', ['*']), null);
});
