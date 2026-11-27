import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { TypertRemoteService, Remote, principalOf } from '@deepseek-ai/dsh-typert-protocol';
import { AccountCore } from './account-core.mjs';
import { secureStore, accountKeyPath } from './secure-store.mjs';
export const name = 'ghostmetal-account';
export const inject = ['typert', 'credentials'];
const initializers = [];
class GMAccount extends TypertRemoteService {
  constructor(ctx, config) {
    super(ctx, 'gmAccount');
    for (const initialize of initializers) initialize.call(this);
    this.active = 0;
    const installRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const keyPath = accountKeyPath(config, { installRoot, exists: existsSync });
    this.core = new AccountCore({ store: secureStore(keyPath),
      busy: () => this.active > 0,
      onKey: key => {
        if (key) process.env.GHOSTMETAL_API_KEY = key; else delete process.env.GHOSTMETAL_API_KEY;
        // Native consumers refresh metadata after replacement/sign-out. The
        // event contains only the reference name, never the credential value.
        ctx.emit('credentials/reference-updated', 'GHOSTMETAL_API_KEY');
      } });
  }
  requireOwner() { if (principalOf(this.ctx.invocation)) throw new Error('OWNER_REQUIRED'); }
  async status() { this.requireOwner(); await this.core.ready; return this.core.snapshot(); }
  async refresh() { this.requireOwner(); return this.core.refresh(); }
  async login(args) { this.requireOwner(); return this.core.login(args?.key); }
  async logout() { this.requireOwner(); return this.core.logout(); }
  async startBrowserLogin() { this.requireOwner(); return this.core.startBrowserLogin(); }
  async pollBrowserLogin(args) { this.requireOwner(); return this.core.pollBrowserLogin(args?.sessionId); }
  async cancelBrowserLogin() { this.requireOwner(); return this.core.cancelBrowserLogin(); }
}
for (const method of ['status','refresh','login','logout','startBrowserLogin','pollBrowserLogin','cancelBrowserLogin']) Remote(GMAccount.prototype[method], {
  kind: 'method', name: method, static: false, private: false, addInitializer: fn => initializers.push(fn)
});
export function apply(ctx, config = {}) {
  const service = new GMAccount(ctx, config), provider = ctx.credentials, saved = {}, wrapped = {};
  for (const method of ['resolve','describe','set','unset']) saved[method] = provider[method];
  const refMatches = ref => ref === 'GHOSTMETAL_API_KEY';
  wrapped.resolve = async function(ref) { if (!refMatches(ref)) return saved.resolve.call(this, ref); const value = await service.core.credential(); return value ? { value, source: 'file' } : undefined; };
  wrapped.describe = async function(ref) { if (!refMatches(ref)) return saved.describe.call(this, ref); const key = await service.core.credential(); return { configured: !!key, writable: true, ...(key ? { source: 'file' } : {}) }; };
  wrapped.set = async function(ref, value) { if (!refMatches(ref)) return saved.set.call(this, ref, value); await service.core.login(value); };
  wrapped.unset = async function(ref) { if (!refMatches(ref)) return saved.unset.call(this, ref); await service.core.logout(); };
  for (const method of Object.keys(wrapped)) provider[method] = wrapped[method];
  const off = ctx.on('llm/stream', (options, next) => (async function* () {
    const gm = options.provider === 'ghostmetal'; if (gm) service.active++;
    try { yield* next(); } finally { if (gm) service.active--; }
  })());
  ctx.effect(() => () => { off(); for (const method of Object.keys(saved)) if (provider[method] === wrapped[method]) provider[method] = saved[method]; }, 'gm-account:dispose');
}
