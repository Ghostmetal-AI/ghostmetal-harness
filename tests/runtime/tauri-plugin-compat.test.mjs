import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply as applyStartupReady } from '../../plugins/ghostmetal-startup-ready/index.mjs';
import { pythonCandidates as workbenchPythonCandidates, nodeExecutable } from '../../plugins/ghostmetal-workbench/runtime-paths.mjs';
import { pythonCandidates as layaPythonCandidates } from '../../plugins/ghostmetal-laya/core.mjs';
import { resolveQualityRuntime } from '../../plugins/ghostmetal-quality/runtime-config.mjs';
import { secureStore } from '../../plugins/ghostmetal-account/secure-store.mjs';
import { qualify, requiredChecks } from '../../packaging/qualification.mjs';
import { stageTauriResources } from '../../scripts/tauri/stage-resources.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function tempDir(t, prefix = 'gm-tauri-compat-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('ghostmetal-startup-ready activates when GM_DESKTOP_RUNTIME=tauri without process.versions.electron', async (t) => {
  const prevRuntime = process.env.GM_DESKTOP_RUNTIME;
  process.env.GM_DESKTOP_RUNTIME = 'tauri';
  t.after(() => {
    if (prevRuntime === undefined) delete process.env.GM_DESKTOP_RUNTIME;
    else process.env.GM_DESKTOP_RUNTIME = prevRuntime;
  });

  const original = async () => ['resolved'];
  let ready = false;
  const ctx = {
    tools: {
      resolve: original,
      get: (name) => ready && name === 'custom_tool',
    },
    effect(fn) {
      this._dispose = fn();
    },
  };

  applyStartupReady(ctx, { required: ['custom_tool'], maxWaitMs: 60 });
  assert.notEqual(ctx.tools.resolve, original);
  setTimeout(() => { ready = true; }, 10);
  const out = await ctx.tools.resolve({});
  assert.deepEqual(out, ['resolved']);
  ctx._dispose?.();
  assert.equal(ctx.tools.resolve, original);
});

test('runtime-paths.mjs resolves bundled Node and Python via GM_RESOURCES_DIR without process.resourcesPath', async (t) => {
  const dir = await tempDir(t);
  const nodeBin = process.platform === 'win32'
    ? path.join(dir, 'runtime/node/node.exe')
    : path.join(dir, 'runtime/node/node');
  await fs.mkdir(path.dirname(nodeBin), { recursive: true });
  await fs.writeFile(nodeBin, 'synthetic-node');

  const workersPy = path.join(dir, 'runtime/gm-python-workers', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
  await fs.mkdir(path.dirname(workersPy), { recursive: true });
  await fs.writeFile(workersPy, 'synthetic-python-workers');

  const primaryPy = path.join(dir, 'runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
  await fs.mkdir(path.dirname(primaryPy), { recursive: true });
  await fs.writeFile(primaryPy, 'synthetic-primary-python');

  const env = { GM_DESKTOP_RUNTIME: 'tauri', GM_RESOURCES_DIR: dir };

  assert.equal(
    nodeExecutable({ environment: env, electron: false, execPath: '/synthetic/sidecar-bin' }),
    nodeBin,
  );

  // Tauri dev mode falls back to execPath only when execPath is a node binary
  const emptyDir = await tempDir(t, 'gm-tauri-empty-');
  const devNode = process.platform === 'win32' ? 'C:\\tools\\node.exe' : '/usr/local/bin/node';
  assert.equal(
    nodeExecutable({
      environment: { GM_DESKTOP_RUNTIME: 'tauri', GM_RESOURCES_DIR: emptyDir },
      electron: false,
      execPath: devNode,
    }),
    devNode,
  );
  assert.throws(
    () => nodeExecutable({
      environment: { GM_DESKTOP_RUNTIME: 'tauri', GM_RESOURCES_DIR: emptyDir },
      electron: false,
      execPath: '/synthetic/non-node-host',
    }),
    /Bundled Node runtime is unavailable/,
  );

  const candidates = workbenchPythonCandidates({ environment: env, installRoot: path.join(dir, 'unused') });
  assert.ok(candidates.includes(primaryPy));
  assert.ok(candidates.includes(workersPy));
  assert.equal(candidates.indexOf(primaryPy) < candidates.indexOf(workersPy), true);
});

test('laya/core.mjs and quality/runtime-config.mjs respect GM_RESOURCES_DIR when process.resourcesPath is absent', async (t) => {
  const dir = await tempDir(t);
  const pyRel = process.platform === 'win32' ? 'python.exe' : 'bin/python3';
  const bundledPy = path.join(dir, 'runtime/primary-runtime/dependencies/python', pyRel);
  await fs.mkdir(path.dirname(bundledPy), { recursive: true });
  await fs.writeFile(bundledPy, 'synthetic-python');

  const env = { GM_RESOURCES_DIR: dir };
  const layaFound = layaPythonCandidates({
    environment: env,
    installRoot: path.join(dir, 'isolated-install'),
  });
  assert.equal(layaFound[0], bundledPy);

  const qualityRuntime = resolveQualityRuntime({}, {
    environment: env,
    installRoot: path.join(dir, 'isolated-install'),
  });
  assert.equal(qualityRuntime.python, bundledPy);
});

test('secure-store.mjs uses io.ghostmetal.desktop keyring with sha256(resolvedPath) on Windows when Tauri keyring mode is enabled', async (t) => {
  const dir = await tempDir(t);
  const keyFile = path.join(dir, 'credentials', 'ghostmetal.dpapi');
  const expectedAccount = crypto.createHash('sha256').update(path.resolve(keyFile)).digest('hex');

  const vault = new Map();
  const seenCalls = [];
  const createEntry = async (service, account, platform) => {
    seenCalls.push({ service, account, platform });
    return {
      getPassword: async () => vault.get(account) ?? null,
      setPassword: async (value) => { vault.set(account, value); },
      deleteCredential: async () => { vault.delete(account); },
    };
  };

  const store = secureStore(keyFile, {
    platform: 'win32',
    preferKeyring: true,
    createEntry,
  });

  assert.equal(await store.read(), undefined);
  await store.write('gm1_synthetic_AAAAAAAAAAA');
  assert.equal(await store.read(), 'gm1_synthetic_AAAAAAAAAAA');
  assert.equal(vault.get(expectedAccount), 'gm1_synthetic_AAAAAAAAAAA');
  assert.deepEqual(seenCalls[0], {
    service: 'io.ghostmetal.desktop',
    account: expectedAccount,
    platform: 'win32',
  });
  // No plaintext/DPAPI file created in keyring mode
  await assert.rejects(fs.access(keyFile), { code: 'ENOENT' });

  await store.remove();
  assert.equal(await store.read(), undefined);
});

test('secure-store.mjs activates Tauri keyring mode via GM_DESKTOP_RUNTIME=tauri and falls back once to legacy Windows DPAPI', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = await tempDir(t);
  const keyFile = path.join(dir, 'credentials', 'ghostmetal.dpapi');
  const legacySecret = 'gm1_synthetic_BBBBBBBBBBB';

  // Write a real legacy DPAPI file using default Electron/Node mode
  await secureStore(keyFile, { platform: 'win32', preferKeyring: false }).write(legacySecret);

  const prevRuntime = process.env.GM_DESKTOP_RUNTIME;
  process.env.GM_DESKTOP_RUNTIME = 'tauri';
  t.after(() => {
    if (prevRuntime === undefined) delete process.env.GM_DESKTOP_RUNTIME;
    else process.env.GM_DESKTOP_RUNTIME = prevRuntime;
  });

  const vault = new Map();
  let getCount = 0;
  const createEntry = async (service, account) => {
    assert.equal(service, 'io.ghostmetal.desktop');
    return {
      getPassword: async () => { getCount++; return vault.get(account) ?? null; },
      setPassword: async (value) => { vault.set(account, value); },
      deleteCredential: async () => { vault.delete(account); },
    };
  };

  const tauriStore = secureStore(keyFile, { platform: 'win32', createEntry });
  // First read falls back to legacy DPAPI and migrates into keyring
  assert.equal(await tauriStore.read(), legacySecret);
  const expectedAccount = crypto.createHash('sha256').update(path.resolve(keyFile)).digest('hex');
  assert.equal(vault.get(expectedAccount), legacySecret);

  // Remove legacy file to verify second read comes strictly from keyring (read-once fallback)
  await fs.rm(keyFile);
  assert.equal(await tauriStore.read(), legacySecret);
  assert.equal(getCount, 2);
});

test('qualification.mjs accepts carrier=tauri-v2 with retiredElectronGates and rejects invalid values', async (t) => {
  const dir = await tempDir(t);
  const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  const upstreamCommit = 'c'.repeat(40);
  const target = { id: 'synthetic-tauri', platform: process.platform, arch: process.arch, format: '.exe' };
  const artifact = Buffer.from('SYNTHETIC TAURI BUNDLE');
  await fs.writeFile(path.join(dir, 'installer.exe'), artifact);

  const makeReceipt = (extra = {}) => {
    const receipt = {
      schema: 1,
      target: target.id,
      upstreamCommit,
      buildId: 'tauri-build-1',
      status: 'completed',
      distribution: 'unsigned-preview',
      carrier: 'tauri-v2',
      retiredElectronGates: {
        'narb-source.json': 'retired_in_tauri_v2',
        'office-asar-compat.json': 'retired_in_tauri_v2',
      },
      artifact: { path: 'installer.exe', sha256: hash(artifact) },
      checks: [],
      ...extra,
    };
    for (const check of requiredChecks) {
      const evidence = {
        schema: 1,
        executed: true,
        status: 'passed',
        check,
        target: target.id,
        buildId: receipt.buildId,
        artifactSha256: receipt.artifact.sha256,
        assertions: [{ name: 'ok', passed: true }],
        historyPreserved: true,
        attachmentsPreserved: true,
        newCompactions: 0,
        earlyCompactionEnabled: false,
      };
      const bytes = JSON.stringify(evidence);
      receipt.checks.push({ name: check, status: 'passed', evidence: { path: `${check}.json`, sha256: hash(bytes) } });
    }
    return receipt;
  };

  const valid = makeReceipt();
  for (const check of requiredChecks) {
    const evidence = {
      schema: 1,
      executed: true,
      status: 'passed',
      check,
      target: target.id,
      buildId: valid.buildId,
      artifactSha256: valid.artifact.sha256,
      assertions: [{ name: 'ok', passed: true }],
      historyPreserved: true,
      attachmentsPreserved: true,
      newCompactions: 0,
      earlyCompactionEnabled: false,
    };
    await fs.writeFile(path.join(dir, `${check}.json`), JSON.stringify(evidence));
  }

  const verified = await qualify({ receipt: valid, directory: dir, target, upstreamCommit });
  assert.equal(verified.status, 'UNSIGNED_PREVIEW_EVIDENCE_VERIFIED');
  assert.equal(verified.carrier, 'tauri-v2');

  await assert.rejects(
    qualify({ receipt: makeReceipt({ carrier: 'unknown-carrier' }), directory: dir, target, upstreamCommit }),
    /INVALID_CARRIER/,
  );
  await assert.rejects(
    qualify({
      receipt: makeReceipt({ retiredElectronGates: { 'narb-source.json': 'still-required' } }),
      directory: dir,
      target,
      upstreamCommit,
    }),
    /INVALID_RETIRED_ELECTRON_GATES/,
  );
});

test('stageTauriResources stages plain files, strips .pyc, verifies all 15 overlay packages (20 files), and writes retirement receipt', async (t) => {
  const dir = await tempDir(t, 'gm-tauri-stage-');
  const fakeRoot = path.join(dir, 'repo');
  const candidateDir = path.join(fakeRoot, '.build/runtime/cand1');
  const outputDir = path.join(fakeRoot, '.build/tauri-resources/cand1');

  // Copy real overlay manifest structure and populate deterministic synthetic candidate files
  const realOverlay = JSON.parse(await fs.readFile(path.join(ROOT, 'patches/runtime-overlay.json'), 'utf8'));
  const syntheticOverlay = structuredClone(realOverlay);
  await fs.mkdir(path.join(fakeRoot, 'patches'), { recursive: true });
  await fs.mkdir(path.join(fakeRoot, 'scripts/tauri'), { recursive: true });
  await fs.copyFile(path.join(ROOT, 'scripts/tauri/sidecar-entry.mjs'), path.join(fakeRoot, 'scripts/tauri/sidecar-entry.mjs'));

  const candidateNm = path.join(candidateDir, 'node_modules');
  await fs.mkdir(candidateNm, { recursive: true });
  for (const pkg of syntheticOverlay.packages) {
    const pkgDir = path.join(candidateNm, pkg.name);
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version }));
    for (const file of pkg.files) {
      const dst = path.join(pkgDir, file.path);
      await fs.mkdir(path.dirname(dst), { recursive: true });
      const content = Buffer.from(`// synthetic ${pkg.name}@${pkg.version} ${file.path}\n`, 'utf8');
      await fs.writeFile(dst, content);
      file.afterSha256 = crypto.createHash('sha256').update(content).digest('hex');
    }
  }
  await fs.writeFile(path.join(fakeRoot, 'patches/runtime-overlay.json'), JSON.stringify(syntheticOverlay, null, 2));

  await fs.mkdir(path.join(candidateDir, 'plugins/demo'), { recursive: true });
  await fs.writeFile(path.join(candidateDir, 'plugins/demo/index.mjs'), 'export const ok = true;\n');
  await fs.mkdir(path.join(candidateDir, 'plugins/demo/__pycache__'), { recursive: true });
  await fs.writeFile(path.join(candidateDir, 'plugins/demo/__pycache__/worker.cpython-312.pyc'), 'pyc-bytes');
  await fs.writeFile(path.join(candidateDir, 'plugins/demo/worker.py'), 'print("ok")\n');
  await fs.mkdir(path.join(candidateDir, 'skills/demo'), { recursive: true });
  await fs.writeFile(path.join(candidateDir, 'skills/demo/SKILL.md'), '# Demo\n');
  await fs.writeFile(path.join(candidateDir, 'package.json'), JSON.stringify({ name: 'candidate', private: true }));
  await fs.writeFile(path.join(candidateDir, 'staging-receipt.json'), JSON.stringify({
    schema: 1,
    status: 'RUNTIME_CANDIDATE_STAGED',
    pluginsIncluded: true,
  }));

  const { receipt, receiptPath } = await stageTauriResources('cand1', {
    root: fakeRoot,
    candidateDir,
    outputDir,
    scopeRoot: path.join(fakeRoot, '.build'),
  });

  assert.equal(receipt.status, 'TAURI_RESOURCES_STAGED');
  assert.equal(receipt.carrier, 'tauri-v2');
  assert.equal(receipt.asarPresent, false);
  assert.equal(receipt.bytecodeSanitized, true);
  assert.equal(receipt.pycCount, 0);
  assert.equal(receipt.bytecodeRemovedCount, 1);
  assert.equal(receipt.overlayPackages, 15);
  assert.equal(receipt.overlayFiles, 20);
  assert.deepEqual(receipt.retiredElectronGates, {
    'narb-source.json': 'retired_in_tauri_v2',
    'office-asar-compat.json': 'retired_in_tauri_v2',
  });
  await assert.rejects(fs.access(path.join(outputDir, 'plugins/demo/__pycache__')), { code: 'ENOENT' });
  await fs.access(path.join(outputDir, 'scripts/tauri/sidecar-entry.mjs'));
  await fs.access(receiptPath);
});
