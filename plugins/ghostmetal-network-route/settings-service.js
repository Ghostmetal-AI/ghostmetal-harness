import { TypertRemoteService, Remote, principalOf } from '@deepseek-ai/dsh-typert-protocol';

const initializers = [];

export class NetworkSettings extends TypertRemoteService {
  constructor(ctx, route) {
    super(ctx, 'gmNetworkSettings');
    for (const initialize of initializers) initialize.call(this);
    this.route = route;
  }
  requireOwner() {
    if (principalOf(this.ctx.invocation)) throw Error('OWNER_REQUIRED');
  }
  async status() {
    this.requireOwner();
    return this.route.status();
  }
  async configure(args) {
    this.requireOwner();
    return this.route.configure(args ?? {});
  }
}

for (const method of ['status', 'configure']) {
  Remote(NetworkSettings.prototype[method], {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    addInitializer: fn => initializers.push(fn),
  });
}

export function registerNetworkSettings(ctx, route) {
  return new NetworkSettings(ctx, route);
}
