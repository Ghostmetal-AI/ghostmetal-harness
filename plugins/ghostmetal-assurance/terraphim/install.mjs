import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {downloadAsset} from '../../ghostmetal-laya/download.mjs';
import {acquireCacheLock, atomicJSON, canonicalRoot, noLinks, verifyAsset} from '../../ghostmetal-laya/files.mjs';
import {run} from '../../ghostmetal-laya/process.mjs';
import {pythonCandidates,externalResourcePath} from '../../ghostmetal-workbench/runtime-paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const TERRAPHIM_PINS = JSON.parse(await fs.readFile(path.join(here, '../third_party/terraphim/binary-pins.json'), 'utf8'));
const OWNER = 'ghostmetal-terraphim-cache-v1';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function searchEnvironment(home, source = process.env) {
  const result = {HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home, TMPDIR: home, PYTHONUTF8: '1', PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1'};
  for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'Path', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL']) if (source[key]) result[key] = source[key];
  return result;
}
export async function ownedRoot(parent, create = false) {
  if (typeof parent !== 'string' || !path.isAbsolute(parent) || parent.includes('\0')) throw Error('ABSOLUTE_CACHE_PATH_REQUIRED');
  const root = await noLinks(path.join(await canonicalRoot(parent), '.ghostmetal-terraphim-v1'));
  try {
    if (JSON.parse(await fs.readFile(await noLinks(path.join(root, 'owner.json')), 'utf8')).owner !== OWNER) throw Error('CACHE_OWNER_MISMATCH');
  } catch (error) {
    if (error.code !== 'ENOENT' || !create) throw error;
    try { if ((await fs.readdir(root)).length) throw Error('NONEMPTY_UNOWNED_CACHE'); } catch (read) { if (read.code !== 'ENOENT') throw read; }
    await fs.mkdir(root, {recursive: true}); await atomicJSON(path.join(root, 'owner.json'), {owner: OWNER});
  }
  return root;
}

export class TerraphimInstall {
  constructor({stateDir, pins = TERRAPHIM_PINS, platform = process.platform, arch = process.arch, download = downloadAsset, fetchImpl, probe} = {}) {
    this.stateDir = path.resolve(stateDir); this.pins = pins; this.target = platform + '-' + arch;
    this.pin = pins.schemaVersion === 1 ? pins.targets[this.target] : undefined;
    this.download = download; this.fetchImpl = fetchImpl; this.qualify = probe ?? ((...args) => this.probe(...args));
    this.phase = this.pin ? 'uninstalled' : 'unsupported'; this.error = null; this.progress = null; this.installed = false; this.closed = false;
    this.settings = {cachePath: path.join(this.stateDir, 'cache'), enabled: true};
    this.ready = this.initialize();
  }
  async initialize() {
    try { const saved = JSON.parse(await fs.readFile(path.join(this.stateDir, 'settings.json'), 'utf8')); if (typeof saved.cachePath === 'string' && path.isAbsolute(saved.cachePath)) this.settings.cachePath = saved.cachePath; this.settings.enabled = saved.enabled !== false; }
    catch (error) { if (error.code !== 'ENOENT') {this.error = 'SETTINGS_INVALID'; return;} }
    await this.observe();
  }
  asset() {
    if (!this.pin) throw Error('BINARY_TARGET_UNQUALIFIED');
    return {...this.pin, path: this.pin.version + '/' + this.target + '/' + this.pin.filename};
  }
  async receipt(root) {
    const receipt = JSON.parse(await fs.readFile(await noLinks(path.join(root, 'current.json')), 'utf8'));
    if (receipt.pinHash !== digest(this.pin) || receipt.target !== this.target || receipt.version !== this.pin?.version || receipt.nativeQualified !== true) throw Error('INSTALL_RECEIPT_INVALID');
    return receipt;
  }
  async observe(preservePhase = false) {
    const wasInstalled = this.installed;
    if (!this.pin) {this.installed = false; return;}
    try { const root = await ownedRoot(this.settings.cachePath); await this.receipt(root); await verifyAsset(root, this.asset()); this.installed = true; if (!preservePhase) this.phase = 'installed'; }
    catch (error) { this.installed = false; if (wasInstalled) this.phase = 'error'; if (error.code !== 'ENOENT' || wasInstalled) this.error = error.message; }
  }
  async status() {
    await this.ready;
    if (this.installed && !this.operation) await this.observe(true);
    return {phase: this.phase, target: this.target, version: this.pin?.version ?? null, bytes: this.pin?.bytes ?? 0, supported: Boolean(this.pin), installed: this.installed,
      enabled: this.settings.enabled, settings: {...this.settings}, progress: this.progress, error: this.error, active: Boolean(this.operation), nativeQualified: this.installed,
      license: 'MIT', licenseCaveat: 'The pinned Cargo manifest declares MIT. The license notice is from later upstream main; see bundled provenance.json.'};
  }
  async configure(args = {}) {
    await this.ready; this.requireOpen(); if (this.operation) throw Error('INSTALL_BUSY');
    if (Object.keys(args).some(key => !['cachePath', 'enabled'].includes(key))) throw Error('INVALID_SETTING');
    const next = {...this.settings};
    if (args.cachePath !== undefined) { if (typeof args.cachePath !== 'string' || !path.isAbsolute(args.cachePath) || args.cachePath.includes('\0')) throw Error('ABSOLUTE_CACHE_PATH_REQUIRED'); next.cachePath = await canonicalRoot(args.cachePath); }
    if (args.enabled !== undefined) { if (typeof args.enabled !== 'boolean') throw Error('INVALID_SETTING'); next.enabled = args.enabled; }
    this.requireOpen(); if (this.operation) throw Error('INSTALL_BUSY');
    await atomicJSON(path.join(this.stateDir, 'settings.json'), next); this.settings = next; this.phase = this.pin ? 'uninstalled' : 'unsupported'; this.error = null; await this.observe(); return this.status();
  }
  async install() {
    await this.ready; this.requireOpen(); if (this.operation) throw Error('INSTALL_BUSY'); if (!this.pin) throw Error('BINARY_TARGET_UNQUALIFIED');
    const controller = this.controller = new AbortController(); this.phase = 'preparing'; this.error = null;
    this.operation = this.installOwned(controller.signal).catch(error => {this.phase = controller.signal.aborted ? 'cancelled' : 'error'; this.error = error.code === 'ENOENT' ? 'PYTHON_OR_FILE_UNAVAILABLE' : String(error.message).slice(0, 300);})
      .finally(() => {this.operation = null; this.controller = null; this.progress = null;});
    return this.status();
  }
  async installOwned(signal) {
    signal.throwIfAborted(); this.requireOpen();
    const root = await ownedRoot(this.settings.cachePath, true), release = await acquireCacheLock(root);
    try {
      signal.throwIfAborted(); this.phase = 'downloading'; const asset = this.asset();
      const binary = await this.download(root, asset, {signal, fetchImpl: this.fetchImpl, onProgress: bytes => {this.progress = {bytes, total: asset.bytes};}});
      await verifyAsset(root, asset); signal.throwIfAborted();
      if (process.platform !== 'win32') await fs.chmod(binary, 0o755);
      signal.throwIfAborted(); this.phase = 'verifying'; await this.qualify(binary, root, signal); signal.throwIfAborted();
      await atomicJSON(path.join(root, 'current.json'), {version: this.pin.version, target: this.target, pinHash: digest(this.pin), nativeQualified: true, qualifiedAt: new Date().toISOString()});
      this.installed = true; this.phase = 'installed'; this.error = null;
    } finally { await release(); }
  }
  async binary() {
    await this.ready; if (this.closed || !this.settings.enabled || !this.pin || !this.installed) return null;
    const root = await ownedRoot(this.settings.cachePath); await this.receipt(root); return verifyAsset(root, this.asset());
  }
  async cancel() {await this.ready; this.controller?.abort(Error('INSTALL_CANCELLED')); await this.operation; return this.status();}
  requireOpen() {if (this.closed) throw Error('INSTALLER_CLOSED');}
  async close() {this.closed = true; this.controller?.abort(Error('INSTALL_CANCELLED')); await this.ready; await this.operation;}
  async probe(binary, root, signal) {
    // Extraction/search appends its own temporary paths. Keep the synthetic
    // probe short even when the selected install directory is deeply nested.
    const temporary = await fs.realpath(os.tmpdir());
    const directory = await fs.mkdtemp(path.join(temporary, 'gm-terraphim-'));
    try {
      const source = path.join(directory, 'source'); await fs.mkdir(source);
      await fs.writeFile(path.join(source, 'sample.txt'), 'terraphimqualificationtoken\nЁмкость буфера\n', 'utf8');
      const config = path.join(directory, 'request.json'); await fs.writeFile(config, JSON.stringify({binary, allowed_roots: [source], state_dir: path.join(directory, 'projection')}));
      const python = pythonCandidates({installRoot: path.resolve(here, '../../..')})[0]; if (!python) throw Error('PYTHON_UNAVAILABLE');
      const result = JSON.parse(await run(python, ['-I', '-B', '-X', 'utf8', externalResourcePath(path.join(here, '../third_party/terraphim/adapter.py')), '--config', config, '--query', 'terraphimqualificationtoken'], {signal, cwd: directory, env: searchEnvironment(directory), timeoutMs: 30000, maxOutput: 1048576}));
      if (result.status !== 'ok' || result.version !== this.pin.version || !result.hits?.some(hit => hit.snippet.includes('terraphimqualificationtoken')) || result.provenance?.search_only !== true) throw Error('NATIVE_QUALIFICATION_FAILED');
    } finally {
      if (path.dirname(directory) !== temporary || !path.basename(directory).startsWith('gm-terraphim-')) throw Error('PROBE_CLEANUP_SCOPE_INVALID');
      await fs.rm(directory, {recursive: true, force: true});
    }
  }
}
