import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function pathForPlatform(platform = process.platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function normalizeHomeKey(dirPath, platform = process.platform) {
  const resolved = pathForPlatform(platform).resolve(dirPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function defaultTauriHome({ env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  const p = pathForPlatform(platform);
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || (env.USERPROFILE ? p.join(env.USERPROFILE, 'AppData', 'Local') : p.join(homedir, 'AppData', 'Local'));
    return p.join(base, 'GhostMetal');
  }
  if (platform === 'darwin') {
    return p.join(homedir, 'Library', 'Application Support', 'GhostMetal');
  }
  const base = env.XDG_DATA_HOME || p.join(homedir, '.local', 'share');
  return p.join(base, 'GhostMetal');
}

export function isDefaultTauriHome(home, { env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  if (typeof home !== 'string' || !home.trim()) return false;
  const expected = defaultTauriHome({ env: { ...env, DSH_HOME: undefined }, platform, homedir });
  return normalizeHomeKey(home, platform) === normalizeHomeKey(expected, platform);
}

function resolveImporterPath(resourcesDir) {
  const candidates = [
    resourcesDir && path.join(resourcesDir, 'plugins/ghostmetal-workspace-context/preview-import.mjs'),
    path.resolve(HERE, '../../plugins/ghostmetal-workspace-context/preview-import.mjs'),
  ].filter(Boolean);
  return candidates.find((file) => fs.existsSync(file)) || null;
}

export async function runAutoLegacyMigration({
  resourcesDir,
  home,
  env = process.env,
  platform = process.platform,
  homedir,
  force = false,
  logger = null,
} = {}) {
  if (env.GM_SKIP_LEGACY_MIGRATION === '1') {
    return { status: 'SKIPPED_BY_ENV' };
  }
  if (!force && env.GM_AUTO_MIGRATE_LEGACY !== '1') {
    const resolvedHomedir = homedir !== undefined ? homedir : os.homedir();
    if (!isDefaultTauriHome(home, { env, platform, homedir: resolvedHomedir })) {
      return { status: 'SKIPPED_CUSTOM_HOME' };
    }
  }
  const importerPath = resolveImporterPath(resourcesDir);
  if (!importerPath) {
    return { status: 'IMPORTER_UNAVAILABLE' };
  }
  try {
    const mod = await import(pathToFileURL(importerPath).href);
    if (typeof mod?.importLegacyProfiles !== 'function') {
      return { status: 'IMPORTER_UNAVAILABLE' };
    }
    return await mod.importLegacyProfiles({
      targetHome: home,
      env,
      platform,
      homedir,
      recordReceipt: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (typeof logger === 'function') {
      logger(`[legacy-migration] warning: ${message}`);
    } else {
      process.stderr.write(`[legacy-migration] warning: ${message}\n`);
    }
    return { status: 'ERROR', error: message };
  }
}
