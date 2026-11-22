import {TypertRemoteService, Remote, principalOf} from '@deepseek-ai/dsh-typert-protocol';
const initializers = [];
class ImageSettingsService extends TypertRemoteService {
  constructor(ctx, preferences, listModels) {
    super(ctx, 'gmImageSettings');
    for (const initialize of initializers) initialize.call(this);
    this.preferences = preferences; this.listModels = listModels;
  }
  // SRC exposes positional names; defaults belong inside the body, not signature.
  requireOwner() { if (principalOf(this.ctx.invocation)) throw Error('OWNER_REQUIRED'); }
  async status(args) { this.requireOwner(); args ??= {}; return this.preferences.status(args.sessionId); }
  async set(args) { this.requireOwner(); args ??= {}; return this.preferences.set({model:args.model,sessionId:args.sessionId}); }
  async catalog() { this.requireOwner(); return {models: await this.listModels({timeoutMs:15000})}; }
}
for (const method of ['status','set','catalog']) Remote(ImageSettingsService.prototype[method], {
  kind:'method',name:method,static:false,private:false,addInitializer:fn=>initializers.push(fn)
});
export function registerImageSettings(ctx, preferences, listModels) {
  return new ImageSettingsService(ctx,preferences,listModels);
}
