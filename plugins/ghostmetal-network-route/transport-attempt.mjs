import {AsyncLocalStorage} from 'node:async_hooks';
import diagnostics from 'node:diagnostics_channel';

const evidenceKey = Symbol.for('ghostmetal.transport-not-sent.v1');
const beforeConnectCodes = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

function own(value, key) {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
  } catch { return undefined; }
}

function connectionFailedBeforeSend(error) {
  const seen = new Set();
  let proven = false;
  for (let current = error, depth = 0; current && depth < 8 && !seen.has(current); depth++) {
    seen.add(current);
    // HTTP failures and aggregated/mixed connection attempts are not proof.
    if (own(current, 'status') !== undefined || own(current, 'errors') !== undefined) return false;
    const code = own(current, 'code');
    if (code !== undefined) {
      if (!beforeConnectCodes.has(code)) return false;
      const syscall = own(current, 'syscall');
      if (code !== 'UND_ERR_CONNECT_TIMEOUT' && syscall !== 'connect' && syscall !== 'getaddrinfo') return false;
      proven = true;
    }
    current = own(current, 'cause');
  }
  return proven;
}

// This observer never retries, changes a request, or persists request data. The
// absence of network events is NOT evidence: one request/create and no possible
// header transmission are required, followed by a specific connection failure.
// A redirect's first send invalidates the proof, even if the next lookup fails.
export function createTransportAttemptObserver() {
  const scopes = new AsyncLocalStorage(), requests = new WeakMap(), subscriptions = [];
  let disposed = false;
  const subscribe = (name, listener) => {
    const channel = diagnostics.channel(name);
    const guarded = message => { try { listener(message); } catch {} };
    channel.subscribe(guarded); subscriptions.push(() => channel.unsubscribe(guarded));
  };
  subscribe('undici:request:create', ({request}) => {
    const scope = scopes.getStore();
    if (!scope || !request || disposed) return;
    scope.created++;
    requests.set(request, scope);
  });
  for (const event of ['undici:client:sendHeaders', 'undici:request:bodySent', 'undici:request:headers']) {
    subscribe(event, ({request}) => {
      const scope = request && requests.get(request);
      if (scope) scope.possiblySent = true;
    });
  }
  return {
    run(operation) {
      if (disposed) return operation();
      const scope = {created: 0, possiblySent: false};
      return scopes.run(scope, async () => {
        try { return await operation(); }
        catch (error) {
          if (!disposed && scope.created === 1 && !scope.possiblySent && connectionFailedBeforeSend(error)) {
            try { Object.defineProperty(error, evidenceKey, {value: true}); } catch {}
          }
          throw error;
        }
      });
    },
    dispose() {
      disposed = true;
      for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
      scopes.disable();
    }
  };
}
