import {TypertRemoteService, Remote, principalOf} from '@deepseek-ai/dsh-typert-protocol';
const initializers = [];
export const TERRAPHIM_REMOTE_METHODS = ['status', 'configure', 'install', 'cancel'];
export class TerraphimSettings extends TypertRemoteService {
  constructor(ctx, core) {super(ctx, 'gmTerraphimSettings'); for (const fn of initializers) fn.call(this); this.core = core;}
  requireOwner() {if (principalOf(this.ctx.invocation)) throw Error('OWNER_REQUIRED');}
  async status() {this.requireOwner(); return this.core.status();}
  async configure(args) {this.requireOwner(); return this.core.configure(args);}
  async install() {this.requireOwner(); return this.core.install();}
  async cancel() {this.requireOwner(); return this.core.cancel();}
}
for (const name of TERRAPHIM_REMOTE_METHODS) Remote(TerraphimSettings.prototype[name], {kind: 'method', name, static: false, private: false, addInitializer: fn => initializers.push(fn)});
export function registerTerraphimSettings(ctx, core) {return new TerraphimSettings(ctx, core);}
