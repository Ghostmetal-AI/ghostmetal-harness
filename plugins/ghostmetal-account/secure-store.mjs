import fs from 'node:fs/promises';
import {statSync} from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import os from 'node:os';

const DPAPI_ENV_KEYS = ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','SYSTEMDRIVE','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH','APPDATA','LOCALAPPDATA','USERNAME','USERDOMAIN'];
function dpapiEnv(source = process.env) {
  const env = {};
  for (const key of DPAPI_ENV_KEYS) if (typeof source[key] === 'string' && source[key]) env[key] = source[key];
  return env;
}

export function defaultKeyPath({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  // Explicit DSH_HOME is the profile boundary. No dependency on the install path.
  if (env.DSH_HOME) return path.join(env.DSH_HOME, 'credentials', 'ghostmetal.dpapi');
  const base = platform === 'win32' ? (env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : (env.XDG_DATA_HOME || path.join(home, '.local', 'share'));
  return path.join(base, 'GhostMetal', 'credentials', 'ghostmetal.dpapi');
}

async function nativeEntry(service, account, platform) {
  const { AsyncEntry } = await import('@napi-rs/keyring');
  // Kernel-only Linux fallback loses credentials on reboot. Require a persistent store.
  return new AsyncEntry(service, account, platform === 'linux' ? { linux: { store: 'secret-service' } } : undefined);
}

export function keyringStore(filename, { platform = process.platform, createEntry = nativeEntry, timeoutMs = 10000 } = {}) {
  const identity = createHash('sha256').update(path.resolve(filename)).digest('hex');
  let entryPromise;
  const entry = () => entryPromise ??= Promise.resolve().then(() => createEntry('io.ghostmetal.desktop', identity, platform))
    .catch(() => { entryPromise = undefined; throw new Error('STORE_UNAVAILABLE'); });
  const operate = async (method, ...args) => {
    const controller = new AbortController();
    let timer;
    // Bound both native entry creation and the native operation. Never print native errors.
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('STORE_UNAVAILABLE')); }, timeoutMs);
    });
    try { return await Promise.race([entry().then(value => value[method](...args, controller.signal)), deadline]); }
    catch { throw new Error('STORE_UNAVAILABLE'); }
    finally { clearTimeout(timer); }
  };
  return {
    async read() { return (await operate('getPassword')) ?? undefined; },
    async write(key) { await operate('setPassword', key); },
    async remove() { await operate('deleteCredential'); },
  };
}

export function accountKeyPath(config = {}, { env = process.env, platform = process.platform, installRoot, exists = () => false } = {}) {
  if (config.keyPath) return path.resolve(config.keyPath);
  // Only the exact legacy installation profile may retain its existing DPAPI file.
  // A fresh profile must not inherit another profile's credential.
  const legacy = installRoot && path.resolve(installRoot, 'secrets', 'ghostmetal.dpapi');
  const legacyHome = installRoot && path.resolve(installRoot, 'home-gm');
  if (platform === 'win32' && legacy && env.DSH_HOME && path.resolve(env.DSH_HOME) === legacyHome && exists(legacy)) return legacy;
  return defaultKeyPath({ env, platform });
}
function dpapi(action, value) {
  return new Promise((resolve, reject) => {
    const executable = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    let script;
    try {
      // PowerShell is external to Electron and cannot read its virtual ASAR FS.
      // Keep account storage independent of optional workbench components.
      script=fileURLToPath(new URL('./dpapi.ps1', import.meta.url)).split(path.sep).map(part=>{
        const name=process.platform==='win32'?part.toLowerCase():part;
        return name==='app.asar'||name==='node_modules.asar'?part+'.unpacked':part;
      }).join(path.sep);
      if(!statSync(script).isFile())throw new Error('Missing physical DPAPI helper');
    }
    catch { reject(new Error('STORE_UNAVAILABLE')); return; }
    const child = spawn(executable, ['-NoProfile','-NonInteractive','-InputFormat','None','-ExecutionPolicy','Bypass','-File',script], { windowsHide: true, stdio: ['pipe','pipe','pipe'], env: dpapiEnv() });
    let output = '', failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); reject(new Error('STORE_UNAVAILABLE')); }, 30000);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { output += chunk; if (output.length > 65536) { failed = true; child.kill(); } });
    child.stderr.resume(); child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timer); reject(new Error('STORE_UNAVAILABLE')); });
    child.on('close', code => { clearTimeout(timer); code === 0 && !failed ? resolve(output) : reject(new Error('STORE_UNAVAILABLE')); });
    child.stdin.end(JSON.stringify({ action, value }));
  });
}
function hasRustRpcConfig(override) {
  if (override === false) return false;
  const url = (override && typeof override === 'object' ? (override.url ?? override.rpcUrl) : undefined)
    ?? process.env.GM_RUST_RPC_URL;
  const token = (override && typeof override === 'object' ? (override.token ?? override.rpcToken) : undefined)
    ?? process.env.GM_RUST_RPC_TOKEN;
  return Boolean(typeof url === 'string' && url.trim() && typeof token === 'string' && token.trim());
}

function mapRustVaultError(error) {
  if (error?.code === 'OWNER_REQUIRED' || error?.message === 'OWNER_REQUIRED') {
    return new Error('OWNER_REQUIRED');
  }
  return new Error('STORE_UNAVAILABLE');
}

export function secureStore(filename = defaultKeyPath(), options = {}) {
  const useRustRpc = !options.createEntry
    && options.rustRpc !== false
    && (options.rustRpc === true || hasRustRpcConfig(options.rustRpc));
  if (useRustRpc) {
    const rpc = typeof options.rustRpc === 'object' ? options.rustRpc : undefined;
    const keyPath = path.resolve(filename);
    return {
      async read() {
        try {
          const { callRustRpc } = await import('./rust-rpc.mjs');
          const result = await callRustRpc('/rpc/vault/get', { keyPath }, { rpc });
          if (result === null || result === undefined) return undefined;
          if (typeof result === 'string') return result;
          if (typeof result === 'object' && 'value' in result) return result.value ?? undefined;
          return undefined;
        } catch (error) {
          throw mapRustVaultError(error);
        }
      },
      async write(key) {
        try {
          const { callRustRpc } = await import('./rust-rpc.mjs');
          await callRustRpc('/rpc/vault/set', { keyPath, value: key }, { rpc });
        } catch (error) {
          throw mapRustVaultError(error);
        }
      },
      async remove() {
        try {
          const { callRustRpc } = await import('./rust-rpc.mjs');
          await callRustRpc('/rpc/vault/delete', { keyPath }, { rpc });
        } catch (error) {
          throw mapRustVaultError(error);
        }
      },
    };
  }
  const platform = options.platform ?? process.platform;
  if (platform === 'darwin' || platform === 'linux') return keyringStore(filename, { ...options, platform });
  if (platform !== 'win32') throw new Error('STORE_UNAVAILABLE');
  const dpapiStore = {
    async read() { let value; try { value = await fs.readFile(filename, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; } return dpapi('unprotect', value.trim()); },
    async write(key) {
      const protectedValue = await dpapi('protect', key);
      await fs.mkdir(path.dirname(filename), { recursive: true });
      const temporary = filename + '.' + randomUUID() + '.tmp';
      try { await fs.writeFile(temporary, protectedValue, { mode: 0o600, flag: 'wx' }); await fs.rename(temporary, filename); }
      finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    },
    async remove() { await fs.rm(filename, { force: true }); }
  };
  const preferKeyring = Boolean(options.preferKeyring || process.env.GM_DESKTOP_RUNTIME === 'tauri');
  if (!preferKeyring) return dpapiStore;
  const keyring = keyringStore(filename, { ...options, platform });
  return {
    async read() {
      const value = await keyring.read();
      if (value !== undefined) return value;
      const legacy = await dpapiStore.read();
      if (legacy !== undefined) await keyring.write(legacy).catch(() => {});
      return legacy;
    },
    async write(key) { await keyring.write(key); },
    async remove() {
      await keyring.remove();
      await dpapiStore.remove().catch(() => {});
    },
  };
}
