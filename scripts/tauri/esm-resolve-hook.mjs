import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFastRealpath } from './fast-realpath.mjs';

const runtimeNodeModules = process.env.GM_RUNTIME_NODE_MODULES;
if (runtimeNodeModules) {
  fs.realpathSync = createFastRealpath(fs.realpathSync, { root: runtimeNodeModules, lstatSync: fs.lstatSync });
  module.syncBuiltinESMExports();
}
if (runtimeNodeModules && typeof module.registerHooks === 'function') {
  const anchorUrl = pathToFileURL(path.join(runtimeNodeModules, '_gm_resolve_anchor.mjs')).href;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (err) {
        if (
          err?.code === 'ERR_MODULE_NOT_FOUND'
          && typeof specifier === 'string'
          && !specifier.startsWith('.')
          && !specifier.startsWith('/')
          && !specifier.startsWith('node:')
          && !specifier.startsWith('file:')
          && !specifier.startsWith('data:')
          && context.parentURL !== anchorUrl
        ) {
          return nextResolve(specifier, { ...context, parentURL: anchorUrl });
        }
        throw err;
      }
    },
  });
}
