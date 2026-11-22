/** Await caller-owned work cooperatively. A grace period lets cancellable
 * child processes reach quiescence before an uncooperative adapter is detached.
 * A detached adapter can never resume the caller's subsequent persistence work.
 */
export function settleWithSignal(work, signal, graceMs = 0) {
  if (!signal) return Promise.resolve(work);
  return new Promise((resolve, reject) => {
    let done = false, timer;
    const finish = (fn, value) => {
      if (done) return; done = true; clearTimeout(timer);
      signal.removeEventListener('abort', abort); fn(value);
    };
    const abort = () => {
      const fail = () => finish(reject, signal.reason ?? new DOMException('Aborted', 'AbortError'));
      if (graceMs) timer = setTimeout(fail, graceMs); else fail();
    };
    signal.addEventListener('abort', abort, {once: true});
    Promise.resolve(work).then(value => finish(signal.aborted ? reject : resolve, signal.aborted ? signal.reason : value), error => finish(reject, error));
    if (signal.aborted) abort();
  });
}
