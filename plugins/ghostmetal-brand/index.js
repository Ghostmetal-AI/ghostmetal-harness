import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.join(PLUGIN_DIR, 'fonts');
const WAVES_WORKER_PATH = path.join(PLUGIN_DIR, 'waves-worker.js');
const FONT_FILES = new Set([
  'Archivo-latin.woff2',
  'Archivo-latin-ext.woff2',
  'InterVariable.woff2',
  'InterVariable-Italic.woff2',
  'IBMPlexMono-latin-400.woff2',
  'IBMPlexMono-latin-500.woff2',
  'IBMPlexMono-cyrillic-400.woff2',
  'IBMPlexMono-cyrillic-500.woff2',
]);

const FAVICON_DARK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#0B0B0A"/><rect x="2" y="2" width="60" height="60" rx="10" fill="none" stroke="#262626" stroke-width="2"/><g transform="translate(12 12)"><path fill-rule="evenodd" d="M0 0H40V40H0Z M12 10H21V30H12Z" fill="#ECEAE4"/></g></svg>';
const FAVICON_LIGHT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#ECEAE4"/><rect x="2" y="2" width="60" height="60" rx="10" fill="none" stroke="#CFCBC2" stroke-width="2"/><g transform="translate(12 12)"><path fill-rule="evenodd" d="M0 0H40V40H0Z M12 10H21V30H12Z" fill="#111111"/></g></svg>';

const FONT_FACES_CSS = [
  '@font-face{font-family:"Archivo";font-style:normal;font-weight:100 900;font-stretch:62% 125%;font-display:swap;src:url("/gm-brand/fonts/Archivo-latin.woff2") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}',
  '@font-face{font-family:"Archivo";font-style:normal;font-weight:100 900;font-stretch:62% 125%;font-display:swap;src:url("/gm-brand/fonts/Archivo-latin-ext.woff2") format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}',
  '@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;font-display:swap;src:url("/gm-brand/fonts/InterVariable.woff2") format("woff2")}',
  '@font-face{font-family:"Inter";font-style:italic;font-weight:100 900;font-display:swap;src:url("/gm-brand/fonts/InterVariable-Italic.woff2") format("woff2")}',
  '@font-face{font-family:"IBM Plex Mono";font-style:normal;font-weight:400;font-display:swap;src:url("/gm-brand/fonts/IBMPlexMono-latin-400.woff2") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}',
  '@font-face{font-family:"IBM Plex Mono";font-style:normal;font-weight:500;font-display:swap;src:url("/gm-brand/fonts/IBMPlexMono-latin-500.woff2") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}',
  '@font-face{font-family:"IBM Plex Mono";font-style:normal;font-weight:400;font-display:swap;src:url("/gm-brand/fonts/IBMPlexMono-cyrillic-400.woff2") format("woff2");unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}',
  '@font-face{font-family:"IBM Plex Mono";font-style:normal;font-weight:500;font-display:swap;src:url("/gm-brand/fonts/IBMPlexMono-cyrillic-500.woff2") format("woff2");unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}',
  'body{background-color:#F7F6F2}body[data-ds-dark-theme]{background-color:#111111}',
].join('');

const BOOT_BRAND_SCRIPT = '(()=>{try{document.title="GhostMetal";const m=document.querySelector(\'meta[name="apple-mobile-web-app-title"]\');if(m)m.setAttribute("content","GhostMetal");}catch{}})();';

const FIBER_PHASES = Object.freeze({
  0: 'pending',
  1: 'loading',
  2: 'active',
  3: 'failed',
  4: null,
  5: 'unloading',
});

function isUpstreamPluginName(moduleName) {
  const name = String(moduleName || '');
  return name.startsWith('@deepseek-ai/') || name.startsWith('cordis:');
}

function resolveBaseDir(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl) return null;
  if (baseUrl.startsWith('file://')) {
    try { return path.dirname(fileURLToPath(baseUrl)); } catch { return null; }
  }
  return path.isAbsolute(baseUrl) ? path.dirname(baseUrl) : null;
}

async function findNearestPackageMeta(startDir, moduleName) {
  let dir = startDir;
  for (let depth = 0; depth < 4 && dir; depth++) {
    const pkgFile = path.join(dir, 'package.json');
    try {
      const raw = await fs.readFile(pkgFile, 'utf8');
      const pkg = JSON.parse(raw);
      if (pkg && typeof pkg === 'object') {
        const title = pkg.dsh?.title || pkg.title || pkg.name || undefined;
        const description = pkg.dsh?.description || pkg.description || undefined;
        if (title !== undefined || description !== undefined) {
          return {
            ...(title !== undefined ? { title } : {}),
            ...(description !== undefined ? { description } : {}),
          };
        }
      }
      return undefined;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  void moduleName;
  return undefined;
}

async function readLocalPluginMeta(moduleName, baseUrl, metaCache) {
  const mod = String(moduleName || '');
  const base = typeof baseUrl === 'string' ? baseUrl : '';
  const cacheKey = `${base}::${mod}`;
  if (metaCache.has(cacheKey)) return metaCache.get(cacheKey);
  const promise = (async () => {
    try {
      let resolvedFile = null;
      if (mod.startsWith('file://')) {
        resolvedFile = fileURLToPath(mod);
      } else if (path.isAbsolute(mod)) {
        resolvedFile = mod;
      } else if ((mod.startsWith('./') || mod.startsWith('../')) && base) {
        const baseDir = resolveBaseDir(base);
        if (baseDir) resolvedFile = path.resolve(baseDir, mod);
      } else if (base) {
        try {
          const req = createRequire(base.startsWith('file://') ? fileURLToPath(base) : base);
          const pkgJson = req.resolve(`${mod}/package.json`);
          resolvedFile = pkgJson;
        } catch {
          try {
            const req = createRequire(base.startsWith('file://') ? fileURLToPath(base) : base);
            resolvedFile = req.resolve(mod);
          } catch {}
        }
      }
      if (resolvedFile) {
        const startDir = resolvedFile.endsWith('.json') ? path.dirname(resolvedFile) : path.dirname(resolvedFile);
        const meta = await findNearestPackageMeta(startDir, mod);
        if (meta !== undefined) return meta;
      }
    } catch {}
    return undefined;
  })();
  metaCache.set(cacheKey, promise);
  return promise;
}

async function buildLocalPluginsInventory(loader, metaCache) {
  const rows = loader?.entries?.() || [];
  const filtered = [];
  for (const entry of rows) {
    if (entry?.options?.group) continue;
    const moduleName = entry?.options?.name;
    if (isUpstreamPluginName(moduleName)) continue;
    filtered.push(entry);
  }
  const entries = await Promise.all(filtered.map(async (entry) => {
    const moduleName = entry?.options?.name;
    const base = entry?.parent?.tree?.ctx?.baseUrl;
    const meta = await readLocalPluginMeta(moduleName, base, metaCache);
    const fiber = entry?.fiber;
    const fiberPhase = fiber === undefined ? null : (FIBER_PHASES[fiber.state] ?? null);
    let diagnostic;
    if (fiber !== undefined && fiberPhase === 'failed') {
      try {
        if (typeof fiber.error !== 'undefined' && fiber.error !== null) {
          diagnostic = fiber.error instanceof Error ? fiber.error.message : String(fiber.error);
        } else if (typeof fiber.await === 'function') {
          await Promise.race([
            fiber.await(),
            new Promise((resolve) => setTimeout(resolve, 25)),
          ]);
        }
      } catch (err) {
        diagnostic = err instanceof Error ? err.message : String(err);
      }
    }
    return {
      entryId: entry.id,
      moduleName,
      enabled: !entry.disabled,
      fiberPhase,
      ...(diagnostic === undefined ? {} : { diagnostic }),
      ...(meta === undefined ? {} : { meta }),
    };
  }));
  return JSON.stringify({ entries });
}

export function apply(ctx) {
  if (!ctx) return;
  if (typeof ctx.on === 'function') {
    ctx.on('webserver/index-inject', (table) => {
      if (!Array.isArray(table)) return;
      table.push({ kind: 'style', text: FONT_FACES_CSS });
      table.push({ kind: 'script', placement: 'head', text: BOOT_BRAND_SCRIPT });
    });
  }
  if (typeof ctx.inject === 'function') {
    const cache = new Map();
    const metaCache = new Map();
    ctx.inject(['webServer'], (child) => {
      const server = child.webServer;
      if (typeof server?.register !== 'function') return;
      const disposers = [];
      const registerSafe = (route) => {
        try { disposers.push(server.register(route)); } catch {}
      };
      let inventorySnapJson = null;
      let inventorySnapAt = 0;
      const getLoader = () => child.get?.('loader') || ctx.get?.('loader') || child.root?.loader || ctx.root?.loader;
      const readInventoryJson = async (fresh = false) => {
        const now = Date.now();
        if (!fresh && inventorySnapJson !== null && now - inventorySnapAt < 2000) {
          return inventorySnapJson;
        }
        const json = await buildLocalPluginsInventory(getLoader(), metaCache);
        inventorySnapJson = json;
        inventorySnapAt = Date.now();
        return json;
      };
      const warmTimer = typeof setTimeout === 'function'
        ? setTimeout(() => { readInventoryJson(false).catch(() => {}); }, 1000)
        : null;
      warmTimer?.unref?.();

      registerSafe({
        kind: 'exact',
        path: '/gm-brand/plugins-inventory',
        resource: async (request) => {
          let fresh = false;
          try {
            const u = new URL(request?.url || '/gm-brand/plugins-inventory', 'http://localhost');
            fresh = u.searchParams.get('fresh') === '1';
          } catch {}
          const body = await readInventoryJson(fresh);
          return new Response(body, {
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            },
          });
        },
      });
      registerSafe({
        kind: 'prefix',
        path: '/gm-brand/fonts',
        resource: async (request) => {
          const pathname = new URL(request.url, 'http://localhost').pathname;
          const prefix = '/gm-brand/fonts/';
          if (!pathname.startsWith(prefix)) return new Response('Not Found', { status: 404 });
          const name = pathname.slice(prefix.length);
          if (!FONT_FILES.has(name)) return new Response('Not Found', { status: 404 });
          let bytes = cache.get(name);
          if (!bytes) {
            try {
              bytes = await fs.readFile(path.join(FONTS_DIR, name));
              cache.set(name, bytes);
            } catch {
              return new Response('Not Found', { status: 404 });
            }
          }
          return new Response(bytes, {
            status: 200,
            headers: {
              'content-type': 'font/woff2',
              'cache-control': 'public, max-age=31536000, immutable',
            },
          });
        },
      });
      const svgHeaders = { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=3600' };
      registerSafe({ kind: 'exact', path: '/favicon.svg', resource: async () => new Response(FAVICON_LIGHT_SVG, { status: 200, headers: svgHeaders }) });
      registerSafe({ kind: 'exact', path: '/favicon-dark.svg', resource: async () => new Response(FAVICON_DARK_SVG, { status: 200, headers: svgHeaders }) });
      registerSafe({ kind: 'exact', path: '/gm-brand/favicon.svg', resource: async () => new Response(FAVICON_DARK_SVG, { status: 200, headers: svgHeaders }) });
      registerSafe({
        kind: 'exact',
        path: '/gm-brand/waves-worker.js',
        resource: async () => {
          let bytes = cache.get('waves-worker.js');
          if (!bytes) {
            try {
              bytes = await fs.readFile(WAVES_WORKER_PATH);
              cache.set('waves-worker.js', bytes);
            } catch {
              return new Response('Not Found', { status: 404 });
            }
          }
          return new Response(bytes, {
            status: 200,
            headers: {
              'content-type': 'application/javascript; charset=utf-8',
              'cache-control': 'public, max-age=3600',
            },
          });
        },
      });
      const disposeAll = () => {
        if (warmTimer) clearTimeout(warmTimer);
        for (const d of disposers.reverse()) d();
      };
      if (typeof child.effect === 'function') child.effect(() => disposeAll);
      else if (typeof child.on === 'function') child.on('dispose', disposeAll);
    });
  }
}
