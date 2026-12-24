import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { prefetchBootFiles } from './boot-prefetch.mjs';
import { defaultDataHome, ensureWebProfile, resolveDshLayout, stripWindowsVerbatimPrefix } from './sidecar-entry.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_BRIDGE_PLUGIN = path.join(HERE, 'cli-bridge-plugin.mjs');

export function readCliStartupConfig({ env = process.env, stdin = process.stdin } = {}) {
  const envBridgeToken = typeof env.GM_CLI_BRIDGE_TOKEN === 'string' ? env.GM_CLI_BRIDGE_TOKEN.trim() : '';
  const envBridgePort = Number(env.GM_CLI_BRIDGE_PORT);
  const envRustRpcUrl = typeof env.GM_RUST_RPC_URL === 'string' ? env.GM_RUST_RPC_URL.trim() : '';
  const envRustRpcToken = typeof env.GM_RUST_RPC_TOKEN === 'string' ? env.GM_RUST_RPC_TOKEN.trim() : '';
  delete env.GM_CLI_BRIDGE_TOKEN;
  delete env.GM_RUST_RPC_TOKEN;

  if (envBridgeToken && Number.isInteger(envBridgePort) && envBridgePort > 0) {
    return Promise.resolve({
      cliBridgePort: envBridgePort,
      cliBridgeToken: envBridgeToken,
      ...(envRustRpcUrl ? { rustRpcUrl: envRustRpcUrl } : {}),
      ...(envRustRpcToken ? { rustRpcToken: envRustRpcToken } : {}),
      stdinEnded: Boolean(stdin?.readableEnded),
    });
  }

  if (!stdin || typeof stdin.on !== 'function') {
    return Promise.reject(new Error('CLI_BRIDGE_STARTUP_REQUIRED'));
  }

  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    let stdinEnded = false;

    const cleanup = () => {
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.off('close', onEnd);
      stdin.off('error', onError);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const succeed = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ...payload, stdinEnded });
    };
    const processBuffer = () => {
      const newline = buffer.indexOf('\n');
      const line = (newline === -1 ? buffer : buffer.slice(0, newline)).trim();
      if (newline === -1 && !stdinEnded) return;
      if (!line) {
        if (stdinEnded) fail(new Error('CLI_BRIDGE_STARTUP_REQUIRED'));
        return;
      }
      try {
        const parsed = JSON.parse(line);
        const cliBridgePort = Number(parsed?.cliBridgePort);
        const cliBridgeToken = typeof parsed?.cliBridgeToken === 'string' ? parsed.cliBridgeToken.trim() : '';
        if (!Number.isInteger(cliBridgePort) || cliBridgePort <= 0 || cliBridgePort > 65535 || !cliBridgeToken) {
          throw new Error('CLI_BRIDGE_STARTUP_INVALID');
        }
        const rustRpcUrl = (typeof parsed?.rustRpcUrl === 'string' ? parsed.rustRpcUrl.trim() : '') || envRustRpcUrl;
        const rustRpcToken = (typeof parsed?.rustRpcToken === 'string' ? parsed.rustRpcToken.trim() : '') || envRustRpcToken;
        succeed({
          cliBridgePort,
          cliBridgeToken,
          ...(rustRpcUrl ? { rustRpcUrl } : {}),
          ...(rustRpcToken ? { rustRpcToken } : {}),
          ...(typeof parsed?.home === 'string' && parsed.home.trim() ? { home: parsed.home.trim() } : {}),
          ...(typeof parsed?.workspace === 'string' && parsed.workspace.trim() ? { workspace: parsed.workspace.trim() } : {}),
          ...(typeof parsed?.profile === 'string' && parsed.profile.trim() ? { profile: parsed.profile.trim() } : {}),
        });
      } catch {
        fail(new Error('CLI_BRIDGE_STARTUP_INVALID'));
      }
    };
    const onData = (chunk) => {
      buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      if (buffer.length > 65536) {
        fail(new Error('CLI_BRIDGE_STDIN_TOO_LARGE'));
        return;
      }
      processBuffer();
    };
    const onEnd = () => {
      stdinEnded = true;
      processBuffer();
    };
    const onError = (err) => fail(err);

    if (typeof stdin.setEncoding === 'function') stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.on('end', onEnd);
    stdin.on('close', onEnd);
    stdin.on('error', onError);
    if (typeof stdin.resume === 'function') stdin.resume();
  });
}

export async function bootCliDsh({
  cliBridgePort,
  cliBridgeToken,
  rustRpcUrl,
  rustRpcToken,
  runtimeRoot,
  resourcesDir,
  home,
  workspace,
  profile = 'web',
}) {
  const layout = resolveDshLayout(runtimeRoot, resourcesDir);
  const resolvedResources = stripWindowsVerbatimPrefix(path.resolve(stripWindowsVerbatimPrefix(resourcesDir || layout.resourcesDir)));
  void prefetchBootFiles({ resourcesDir: resolvedResources, unref: true });
  const resolvedHome = stripWindowsVerbatimPrefix(path.resolve(stripWindowsVerbatimPrefix(home || defaultDataHome())));
  const resolvedWorkspace = stripWindowsVerbatimPrefix(path.resolve(stripWindowsVerbatimPrefix(workspace || process.cwd())));

  await ensureWebProfile({
    resourcesDir: resolvedResources,
    runtimeRoot: layout.runtimeRoot,
    home: resolvedHome,
    workspace: resolvedWorkspace,
    profile,
  });

  const pluginPath = stripWindowsVerbatimPrefix(
    fs.existsSync(CLI_BRIDGE_PLUGIN)
      ? CLI_BRIDGE_PLUGIN
      : path.join(resolvedResources, 'scripts/tauri/cli-bridge-plugin.mjs'),
  );
  const patchFile = path.join(os.tmpdir(), `gm-cli-patch-${crypto.randomUUID()}.yml`);
  const patchPayload = [
    { id: 'ghostmetal-brand', disabled: true },
    { insert: [{ id: 'ghostmetal-cli-bridge', name: pluginPath.replaceAll('\\', '/') }] },
  ];
  await fsp.writeFile(patchFile, JSON.stringify(patchPayload, null, 2) + '\n', { mode: 0o600 });

  const childEnv = { ...process.env };
  delete childEnv.GM_SIDECAR_TOKEN;
  delete childEnv.GM_RUST_RPC_TOKEN;
  delete childEnv.GM_CLI_BRIDGE_TOKEN;
  delete childEnv.GM_CLI_BRIDGE_PORT;
  childEnv.GM_CLI_BRIDGE_PORT = String(cliBridgePort);
  childEnv.GM_CLI_BRIDGE_TOKEN = cliBridgeToken;
  if (rustRpcUrl) childEnv.GM_RUST_RPC_URL = rustRpcUrl;
  if (rustRpcToken) childEnv.GM_RUST_RPC_TOKEN = rustRpcToken;
  childEnv.DSH_HOME = resolvedHome;
  childEnv.GM_STATE_DIR = resolvedHome;
  childEnv.GM_DESKTOP_RUNTIME = 'tauri';
  childEnv.GM_RESOURCES_DIR = resolvedResources;
  childEnv.DSH_TELEMETRY_DISABLED = '1';
  childEnv.NODE_NO_WARNINGS = '1';
  if (!childEnv.NODE_COMPILE_CACHE || !childEnv.NODE_COMPILE_CACHE.trim()) {
    const compileCacheDir = path.join(resolvedHome, 'node-compile-cache');
    await fsp.mkdir(compileCacheDir, { recursive: true }).catch(() => {});
    childEnv.NODE_COMPILE_CACHE = compileCacheDir;
  }
  const nodeModulesDir = stripWindowsVerbatimPrefix(path.join(layout.runtimeRoot, 'node_modules'));
  childEnv.GM_RUNTIME_NODE_MODULES = nodeModulesDir;
  childEnv.NODE_PATH = childEnv.NODE_PATH
    ? `${nodeModulesDir}${path.delimiter}${childEnv.NODE_PATH}`
    : nodeModulesDir;

  const esmHookPath = [
    path.join(resolvedResources, 'scripts/tauri/esm-resolve-hook.mjs'),
    path.join(HERE, 'esm-resolve-hook.mjs'),
  ].find((file) => fs.existsSync(file));

  const nodeArgs = [
    ...(esmHookPath ? ['--import', pathToFileURL(esmHookPath).href] : []),
    layout.cli,
    '--profile',
    profile,
    '--patch',
    patchFile,
    '--port',
    '0',
    '--no-open',
  ];
  const child = spawn(
    process.execPath,
    nodeArgs,
    {
      cwd: resolvedWorkspace,
      env: childEnv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  // Drain child stdout/stderr so pipes never stall while dsh is running.
  // Keep a bounded stderr tail so early non-zero exits surface real diagnostics.
  const STDERR_TAIL_MAX = 4096;
  let stderrTail = '';
  child.stdout?.resume();
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    if (process.env.GM_CLI_DEBUG === '1') {
      process.stderr.write(text);
    } else {
      stderrTail += text;
      if (stderrTail.length > STDERR_TAIL_MAX) {
        stderrTail = stderrTail.slice(-STDERR_TAIL_MAX);
      }
    }
  });

  let stopped = false;
  const flushStderrTail = () => {
    if (process.env.GM_CLI_DEBUG !== '1' && stderrTail.trim()) {
      process.stderr.write(stderrTail);
      stderrTail = '';
    }
  };
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = new Promise((resolve) => child.once('close', resolve));
        child.kill('SIGTERM');
        await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1500).unref())]);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 500).unref())]);
        }
      }
    } finally {
      await fsp.rm(patchFile, { force: true }).catch(() => {});
    }
  };

  return { child, patchFile, stop, flushStderrTail };
}

async function runCli() {
  const { values } = parseArgs({
    options: {
      'runtime-root': { type: 'string' },
      'resources-dir': { type: 'string' },
      home: { type: 'string' },
      workspace: { type: 'string' },
      profile: { type: 'string', default: 'web' },
    },
    strict: false,
  });

  const cfg = await readCliStartupConfig({ env: process.env, stdin: process.stdin });
  const runtime = await bootCliDsh({
    cliBridgePort: cfg.cliBridgePort,
    cliBridgeToken: cfg.cliBridgeToken,
    rustRpcUrl: cfg.rustRpcUrl,
    rustRpcToken: cfg.rustRpcToken,
    runtimeRoot: values['runtime-root'],
    resourcesDir: values['resources-dir'],
    home: values.home || cfg.home,
    workspace: values.workspace || cfg.workspace,
    profile: values.profile || cfg.profile || 'web',
  });

  let exiting = false;
  const shutdown = async (code = 0) => {
    if (exiting) return;
    exiting = true;
    const safetyTimer = setTimeout(() => process.exit(code), 3500);
    safetyTimer.unref();
    try { await runtime.stop(); } catch {}
    process.exit(code);
  };

  runtime.child.once('exit', (code) => {
    const exitCode = typeof code === 'number' ? code : 0;
    if (exitCode !== 0) runtime.flushStderrTail?.();
    void shutdown(exitCode);
  });
  process.stdin.on('end', () => void shutdown(0));
  process.stdin.on('close', () => void shutdown(0));
  process.stdin.resume();
  process.on('SIGTERM', () => void shutdown(0));
  process.on('SIGINT', () => void shutdown(0));

  if (cfg.stdinEnded) {
    await shutdown(0);
  }
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
  }
})();

if (isEntrypoint) {
  runCli().catch((err) => {
    process.stderr.write((err instanceof Error ? err.message : String(err)) + '\n');
    process.exit(1);
  });
}
