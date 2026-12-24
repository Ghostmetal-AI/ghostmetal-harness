// Windows scans a file the first time it is opened after an install, an update or
// a definition refresh (~8 ms each). DSH opens ~1,700 files one after another
// while booting, so that alone used to cost 15-25 s. Opening the same files from
// several threads costs a fraction of that. This only reads files: a missing or
// outdated list makes boot slower, never different.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, workerData } from 'node:worker_threads';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PREFETCH_WORKERS = 8;

export function readBootFileList(listFile = path.join(HERE, 'boot-files.json')) {
  try {
    const parsed = JSON.parse(fs.readFileSync(listFile, 'utf8'));
    if (parsed?.schema !== 1 || !Array.isArray(parsed.files)) return [];
    return parsed.files.filter((file) => typeof file === 'string' && file
      && !path.isAbsolute(file) && !/[\\:\0]/.test(file) && !file.split('/').includes('..'));
  } catch {
    return [];
  }
}

/** Start reading the boot files in the background. Resolves when every worker is done; never rejects. */
export function prefetchBootFiles({ resourcesDir, listFile, workers = PREFETCH_WORKERS, env = process.env, unref = false } = {}) {
  if (env.GM_NO_BOOT_PREFETCH === '1') return Promise.resolve(0);
  if (typeof resourcesDir !== 'string' || !resourcesDir.trim()) return Promise.resolve(0);
  const files = readBootFileList(listFile).map((file) => path.join(resourcesDir, file));
  if (!files.length) return Promise.resolve(0);
  const count = Math.min(workers, files.length);
  return Promise.all(Array.from({ length: count }, (_, index) => new Promise((resolve) => {
    try {
      const worker = new Worker(new URL(import.meta.url), {
        // Interleaved, so all threads work on the earliest-needed files first.
        workerData: { gmBootPrefetch: files.filter((_file, i) => i % count === index) },
        execArgv: [],
      });
      if (unref) worker.unref();
      worker.once('error', () => resolve(0));
      worker.once('message', resolve);
      worker.once('exit', () => resolve(0));
    } catch {
      resolve(0);
    }
  }))).then((counts) => counts.reduce((sum, n) => sum + n, 0));
}

if (!isMainThread && Array.isArray(workerData?.gmBootPrefetch)) {
  const { parentPort } = await import('node:worker_threads');
  let read = 0;
  for (const file of workerData.gmBootPrefetch) {
    try {
      fs.readFileSync(file);
      read += 1;
    } catch {}
  }
  parentPort.postMessage(read);
}
