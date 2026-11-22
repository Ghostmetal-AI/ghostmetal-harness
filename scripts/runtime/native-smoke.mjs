import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createHmac, createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { verifyCandidate, createProfile, composeProfile, isolatedEnvironment } from './profile.mjs';
import { sha256 } from './overlay.mjs';
import { prepareGmProfile } from './gm-profile.mjs';
import { requestLocalJson, transportEvidence } from './local-rpc.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
async function freePort() {
  const server = net.createServer(); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise(resolve => child.once('close', resolve)); child.kill('SIGTERM');
  await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 5000).unref())]);
  if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 3000).unref())]); }
}
async function main() {
  const id = process.argv[2];
  const fullGm = process.argv[3] === '--full-gm';
  const replaySource = process.argv[4] === '--replay' ? process.argv[5] : undefined;
  if (process.argv.length > 6 || (process.argv[3] && !fullGm) || (process.argv[4] && !replaySource)) throw new Error('Optional arguments: --full-gm [--replay <immutable copied session>]');
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? '')) throw new Error('Usage: node scripts/runtime/native-smoke.mjs <staged-candidate-id>');
  const installRoot = path.join(ROOT, '.build/runtime', id), candidate = await verifyCandidate(installRoot);
  if (!candidate.receipt.pluginsIncluded) throw new Error('STAGED_PLUGINS_REQUIRED');
  const run = path.join(installRoot, 'native-smoke-' + randomUUID()), home = path.join(run, 'home');
  await fs.mkdir(run, { recursive: true });
  let replayPath, replayHash;
  if (replaySource) {
    const real = await fs.realpath(path.resolve(replaySource));
    if (![path.join(ROOT, '.private') + path.sep, path.join(ROOT, '.build') + path.sep].some(root => real.startsWith(root))) throw Error('REPLAY_REQUIRES_EXISTING_ISOLATED_COPY');
    const manifest = JSON.parse(await fs.readFile(path.join(path.dirname(real), 'fixture-manifest.json')));
    const bytes = await fs.readFile(real); replayHash = sha256(bytes);
    if (manifest.sessionSha256 !== replayHash) throw Error('REPLAY_COPY_MANIFEST_MISMATCH');
    replayPath = path.join(run, 'frozen-session.v4.jsonl.zstd'); await fs.writeFile(replayPath, bytes, { flag: 'wx' });
  }
  const logs = []; let child;
  const fixtureHits = [], fixture = http.createServer((request, response) => {
    fixtureHits.push({ method: request.method, path: request.url, authorizationReceived: !!request.headers.authorization });
    if (request.method !== 'GET' || request.url !== '/models' || request.headers.authorization) { response.writeHead(400); response.end(); return; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ data: [
      { id: 'fixture-image-edit', kind: 'image_generation', capabilities: { image_generation: true, image_editing: true }, image_formats: [{ size: '1024x1024' }], availability: { state: 'available' } },
      { id: 'fixture-image-poster', kind: 'image_generation', capabilities: { image_generation: true, image_editing: false }, image_formats: [{ size: '1024x1024' }], availability: { state: 'available' } },
    ] }));
  });
  try {
  await new Promise((resolve, reject) => { fixture.once('error', reject); fixture.listen(0, '127.0.0.1', resolve); });
  const port = await freePort(), authority = '127.0.0.1:' + port;
  const probePath = path.join(run, 'native-probe.mjs'), preloadPath = path.join(run, 'image-catalog-preload.mjs');
  await fs.copyFile(path.join(ROOT, 'tests/runtime/fixtures/native-probe.mjs'), probePath);
  await fs.copyFile(path.join(ROOT, 'tests/runtime/fixtures/image-catalog-preload.mjs'), preloadPath);
  const entries = [
    { id: 'webserver', config: { host: '127.0.0.1', port } },
    { id: 'web-runtime', config: { openBrowser: false } },
    { id: 'otel', disabled: true }, { id: 'session-telemetry-otel', disabled: true },
    { id: 'session-title-llm', disabled: true },
    { insert: [
      { id: 'gm-images', name: path.join(installRoot, 'plugins/ghostmetal-images/index.js').replaceAll('\\', '/'), config: { stateDir: home } },
      { id: 'gm-native-probe', name: probePath.replaceAll('\\', '/') },
    ] },
  ];
  let fullProfile;
  if (fullGm) fullProfile = await prepareGmProfile({ installRoot, home, workspace: path.join(run, 'workspace'), port,
    extraEntries: [{ insert: [{ id: 'gm-native-probe', name: probePath.replaceAll('\\', '/') }] }] });
  else await createProfile({ home, profile: 'web', bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'], entries });
  const composed = await composeProfile({ installRoot, home, profile: 'web', output: path.join(run, 'composed-config.json') });
  const yaml = createRequire(path.join(installRoot, 'package.json'))('yaml');
  const env = { ...await isolatedEnvironment(home, installRoot), GM_NATIVE_CATALOG_FIXTURE: `http://127.0.0.1:${fixture.address().port}/models`,
    ...(replayPath ? { GM_NATIVE_REPLAY_PATH: replayPath } : {}) };
  const cli = path.join(installRoot, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
  const launch = () => {
    const processChild = spawn(process.execPath, ['--import', pathToFileURL(preloadPath).href, cli, '--profile', 'web', '--no-open'], { cwd: run, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let bytes = 0; const collect = chunk => { bytes += chunk.length; if (bytes < 2097152) logs.push(chunk); };
    processChild.stdout.on('data', collect); processChild.stderr.on('data', collect); return processChild;
  };
  const rpc = async (method, args) => {
    const record = yaml.parse(await fs.readFile(path.join(home, '.credentials.yaml'), 'utf8')).records?.['client-connection/browser-session'];
    if (record?.kind !== 'grant' || record.payload?.version !== 1) throw new Error('LOCAL_SESSION_GRANT_NOT_READY');
    const now = Date.now(), body = Buffer.from(JSON.stringify({ version: 1, authority, issuedAt: now - 5000, expiresAt: now + 55000 })).toString('base64url');
    const signature = createHmac('sha256', Buffer.from(record.payload.secret, 'base64url')).update(body).digest('base64url');
    const cookie = 'dsh-auth-' + createHash('sha256').update(authority).digest('base64url') + '=v1.' + body + '.' + signature;
    const value = await requestLocalJson(`http://${authority}/api/${method}`, { headers: { Cookie: cookie }, deadlineMs: 5000,
      json: { type: 'client-request', rpcId: randomUUID(), method, payload: { args: args === undefined ? {} : { args } } } });
    if (!value.result?.ok) throw new Error('RPC_FAILED: ' + method + ' ' + JSON.stringify(value.result?.error ?? {})); return value.result.value;
  };
  const waitReady = async () => {
    const deadline = Date.now() + 45000; let last;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('NATIVE_HOST_EXITED_' + child.exitCode);
      try {
        const images=await rpc('gmImageSettings/status');
        if(!fullGm)return images;
        const boot=await rpc('gmNativeProbe/bootStatus');
        if(boot.ready)return images;
        last='NATIVE_COMPONENTS_PENDING: '+boot.missing.join(', ');
      } catch (error) {
        if (error.message.startsWith('RPC_FAILED:')) throw error;
        last = error.message;
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('NATIVE_RPC_NOT_READY: ' + last);
  };
    child = launch(); const initial = await waitReady(); assert.equal(initial.effectiveModel, 'auto');
    const available = await rpc('gmNativeProbe/status');
    assert(available.attachments && available.filesystem && available.sessionProjections && available.tools.every(t => t.registered));
    let fullStatus;
    if (fullGm) {
      fullStatus = await rpc('gmNativeProbe/fullStatus');
      assert(fullStatus.teams && fullStatus.tools.every(t => t.registered),
        'NATIVE_COMPONENTS_NOT_READY: ' + JSON.stringify({teams:fullStatus.teams,missing:fullStatus.tools.filter(t=>!t.registered)}));
      assert.deepEqual(fullStatus.modelPreparation, ['glm-5.3-long', 'glm-5.3', 'qwen-3.8-next'].map(model => ({ model, reasoningEffort: 'low', maxTokens: 512 })));
      assert(fullStatus.skills.complete && ['team-ledger', 'gvs5h-hard-task', 'deliverable-select', 'ecc-agents', 'systematic-debugging'].every(name => fullStatus.skills.names.includes(name)));
      const teamLifecycle = await rpc('gmNativeProbe/teamLifecycle'); assert.equal(teamLifecycle.status, 'TEAM_ARTIFACT_LIFECYCLE_PASSED'); assert.equal(teamLifecycle.llmCalls, 0);
      const specialistLifecycle = await rpc('gmNativeProbe/specialistLifecycle'); assert.equal(specialistLifecycle.status, 'SPECIALIST_NATIVE_LIFECYCLE_PASSED'); assert.equal(specialistLifecycle.paidCalls,0);
      const account = await rpc('gmAccount/status'); assert.equal(account.hasKey, false); assert.equal(account.status, 'signed-out');
      const workbench = await rpc('gmWorkbench/status'); assert.equal(workbench.phase, 'ready');
      const historicalReplay = await rpc('gmNativeProbe/historicalReplay'); assert.equal(historicalReplay.registeredInterpreters, 1); assert(historicalReplay.priorImageOffloads > 0);
      fullStatus = { ...fullStatus, accountSignedOut: true, credentialStoreRead: account.error ?? 'empty-profile-readable', workbenchReady: true, historicalReplay, teamLifecycle, specialistLifecycle };
    } else {
      const catalog = await rpc('gmImageSettings/catalog'); assert.deepEqual(catalog.models.map(m => m.id), ['fixture-image-edit', 'fixture-image-poster']);
    }
    const manual = await rpc('gmImageSettings/set', { model: 'fixture-image-poster' }); assert.equal(manual.effectiveModel, 'fixture-image-poster');
    const perSession = await rpc('gmImageSettings/set', { model: 'fixture-image-edit', sessionId: 'native-fixture-session' }); assert.equal(perSession.effectiveModel, 'fixture-image-edit');
    const preferences = path.join(home, 'image-settings/preferences.json'), beforeRestart = sha256(await fs.readFile(preferences));
    await stop(child); child = launch(); const restored = await waitReady(); assert.equal(restored.effectiveModel, 'fixture-image-poster');
    assert.equal((await rpc('gmImageSettings/status', { sessionId: 'native-fixture-session' })).effectiveModel, 'fixture-image-edit');
    assert.equal(sha256(await fs.readFile(preferences)), beforeRestart);
    if (fullGm) assert.deepEqual(await rpc('gmNativeProbe/historicalReplay'), fullStatus.historicalReplay);
    if (replayPath) { assert.equal(sha256(await fs.readFile(replayPath)), replayHash); assert.equal(sha256(await fs.readFile(path.resolve(replaySource))), replayHash); }
    await rpc('gmImageSettings/set', { model: 'auto' }); await rpc('gmImageSettings/set', { model: null, sessionId: 'native-fixture-session' });
    assert((fullGm || fixtureHits.length >= 1) && fixtureHits.every(h => h.method === 'GET' && h.path === '/models' && !h.authorizationReceived));
    const receipt = { schema: 1, status: 'NATIVE_RPC_SMOKE_PASSED', target: `${process.platform}-${process.arch}`, candidate: id,
      candidateReceiptSha256: candidate.receiptSha256, composedSha256: composed.sha256, checks: { nativeHostBoot: true, imageToolsRegistered: true,
        attachmentAndFsServices: true, projectionService: true, imageSettingsStatusSet: true, localFixtureCatalog: !fullGm, preferencesSurviveRestart: true },
      profileScope: fullGm ? 'full-gm-with-explicit-gaps' : 'image-runtime-only', ...(fullGm ? { fullStatus, profileGaps: fullProfile.missing } : {}),
      catalogProvider: fullGm ? 'not-called: signed-out account' : 'local HTTP fixture behind test-only fetch boundary', paidRequests: 0, personalKeyUsed: false,
      realImageGeneration: false, realLongChat: !!replayPath, ...(replayPath ? { realLongChatScope: 'read-only native SessionStore restore before/after host restart; no model turn', storedChatSha256: replayHash } : {}), desktopUI: false, releaseQualified: false };
    await fs.writeFile(path.join(run, 'native-smoke-result.json'), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ ...receipt, run }, null, 2));
  } catch (error) {
    await fs.writeFile(path.join(run, 'native-smoke-result.json'), JSON.stringify({ schema: 1, status: 'NATIVE_RPC_SMOKE_FAILED',
      candidate: id, candidateReceiptSha256: candidate.receiptSha256, error: error.message,
      errorCode: error.code, transport: error.transport ?? transportEvidence(error), releaseQualified: false }, null, 2));
    throw error;
  } finally {
    await stop(child); if (fixture.listening) { fixture.closeAllConnections(); await new Promise(resolve => fixture.close(resolve)); }
    await fs.writeFile(path.join(run, 'native-host.log'), Buffer.concat(logs).toString('utf8').replace(/\?token=\S+/g, '?token=[redacted]'));
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
