// Regenerates boot-files.json, the list boot-prefetch.mjs reads ahead of DSH.
// Run it after a runtime or plugin update:
//   node scripts/tauri/record-boot-files.mjs <staged-resources-dir>
// It boots the CLI and desktop runtimes once each with a temporary profile.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF);
const logDir = process.env.GM_RECORD_BOOT_DIR;

if (logDir) {
  // Preloaded into every Node process of a recorded boot.
  const { default: module, registerHooks } = await import('node:module');
  const seen = new Set();
  const out = path.join(logDir, `${process.pid}.txt`);
  const append = fs.appendFileSync;
  const note = (file) => {
    const name = file instanceof URL ? (file.protocol === 'file:' ? fileURLToPath(file) : '') : file;
    if (typeof name !== 'string' || !name || seen.has(name)) return;
    seen.add(name);
    append(out, name + '\n');
  };
  for (const key of ['readFileSync', 'openSync']) {
    const original = fs[key];
    fs[key] = Object.assign(function recorded(file, ...rest) { note(file); return original.call(this, file, ...rest); }, original);
  }
  for (const key of ['readFile', 'open']) {
    const original = fs.promises[key];
    fs.promises[key] = function recorded(file, ...rest) { note(file); return original.call(this, file, ...rest); };
  }
  module.syncBuiltinESMExports();
  registerHooks({ load(url, context, next) { if (url.startsWith('file:')) note(new URL(url)); return next(url, context); } });
} else if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const resources = fs.realpathSync.native(path.resolve(process.argv[2] ?? ''));
  const node = path.join(resources, process.platform === 'win32' ? 'runtime/node/node.exe' : 'runtime/node/bin/node');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-record-boot-'));

  const boot = async (mode) => {
    const dir = path.join(tmp, mode);
    fs.mkdirSync(path.join(dir, 'log'), { recursive: true });
    const token = crypto.randomBytes(24).toString('hex');
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const child = spawn(node, [path.join(HERE, mode === 'cli' ? 'cli-entry.mjs' : 'sidecar-entry.mjs'),
      '--resources-dir', resources, '--home', path.join(dir, 'home'), '--workspace', path.join(dir, 'workspace')], {
      env: { ...process.env, GM_NO_BOOT_PREFETCH: '1', GM_RECORD_BOOT_DIR: path.join(dir, 'log'), NODE_OPTIONS: `--import=${pathToFileURL(SELF).href}` },
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    try {
      await new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error(`BOOT_TIMEOUT: ${mode}`)), 90_000).unref();
        child.once('exit', (code) => reject(new Error(`BOOT_EXITED: ${mode} ${code}`)));
        server.on('connection', (socket) => { socket.on('error', () => {}); socket.once('data', resolve); });
        child.stdout.on('data', (chunk) => { if (String(chunk).includes('"ready":true')) resolve(); });
        child.stdin.write(JSON.stringify({ token, cliBridgePort: server.address().port, cliBridgeToken: token }) + '\n');
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
    } finally {
      const exited = new Promise((resolve) => (child.exitCode === null ? child.once('exit', resolve) : resolve()));
      child.stdin.end();
      await exited;
      server.close();
    }
    return fs.readdirSync(path.join(dir, 'log')).flatMap((file) => fs.readFileSync(path.join(dir, 'log', file), 'utf8').split('\n'));
  };

  const fold = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const files = new Set();
  const add = (file) => {
    const rel = path.relative(resources, file).replaceAll('\\', '/');
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) files.add(rel);
  };
  for (const raw of (await Promise.all([boot('cli'), boot('desktop')])).flat()) {
    const file = path.resolve(raw.replace(/^\\\\\?\\/, '').replace(/\?.*$/, ''));
    if (!raw || !fold(file).startsWith(fold(resources + path.sep)) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    // Node reads package.json natively while resolving, which the hooks cannot see.
    for (let dir = path.dirname(file); dir.length > resources.length; dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, 'package.json'))) { add(path.join(dir, 'package.json')); break; }
    }
    add(file);
  }
  fs.writeFileSync(path.join(HERE, 'boot-files.json'), JSON.stringify({ schema: 1, files: [...files] }, null, 1) + '\n');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${files.size} files`);
}
