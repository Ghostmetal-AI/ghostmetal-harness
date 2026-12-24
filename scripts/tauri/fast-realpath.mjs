// fs.realpathSync lstats every ancestor directory on every call. DSH makes
// thousands of calls below one runtime directory during boot, so remember the
// resolved parent directories there and only inspect the last path segment.
import path from 'node:path';

export function createFastRealpath(original, { root, lstatSync }) {
  const base = path.resolve(root);
  const fold = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const prefix = fold(base + path.sep);
  const directories = new Map();

  const realDirectory = (dir) => {
    let real = directories.get(dir);
    if (real === undefined) {
      real = dir.length > base.length ? resolveBelow(dir) : original(dir);
      directories.set(dir, real);
    }
    return real;
  };
  const resolveBelow = (file) => {
    if (lstatSync(file).isSymbolicLink()) return original(file);
    return path.join(realDirectory(path.dirname(file)), path.basename(file));
  };

  const fast = function realpathSync(target, options) {
    const enc = typeof options === 'string'
      ? options
      : (options && typeof options === 'object' ? options.encoding : undefined);
    const plain = options === undefined || options === null
      || enc === undefined || enc === 'utf8' || enc === 'utf-8';
    if (!plain || typeof target !== 'string' || target.includes('\0')) return original(target, options);
    const file = path.resolve(target);
    if (!fold(file).startsWith(prefix)) return original(target, options);
    return resolveBelow(file);
  };
  return Object.assign(fast, original);
}
