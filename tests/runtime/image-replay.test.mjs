import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { Session, SessionStore } from '@deepseek-ai/dsh-session';
import { imageOffloadProjection } from '@deepseek-ai/dsh-compaction-image-offload/projection';
import * as replayOnly from '../../plugins/ghostmetal-image-replay/index.mjs';

function history(id, offload = true) {
  const session = Session.create(id, undefined, undefined, 0, [imageOffloadProjection]);
  const event = session.append('user/message', { id: 'historic-message', role: 'user', source: { kind: 'user' }, content: [
    { type: 'image', attachment: { attachmentId: 'historic-image', mediaType: 'image/png', bytes: 8, width: 1, height: 1 } },
  ] }, { surfaceOp: 'append' });
  if (offload) session.append('image/offload', { targets: [{ seq: event.seq, imageIndexes: [0] }] });
  return session;
}
test('native SessionStore restores historical offload only after replay-only profile plugin mounts', async t => {
  const ctx = new Context(); await ctx.plugin(SessionStore); t.after(() => ctx.fiber.dispose());
  const stored = history('historic-store-replay');
  const seed = structuredClone(stored.snapshotEvents()), before = JSON.stringify(seed);
  const restore = () => ctx.sessions.prepare(stored.id, { seed, meta: structuredClone(stored.header), inheritedEventCount: 0, eventState: 'detached' });
  assert.throws(restore, /projection|interpreter|image\/offload/i);
  await ctx.plugin(replayOnly);
  const restored = restore(); assert(restored.deriveMessages().length > 0);
  assert.equal(JSON.stringify(restored.snapshotEvents().slice(0, seed.length)), before);
  assert.equal(JSON.stringify(seed), before);
  assert.equal(ctx.sessions.messageProjections.filter(p => p.type === 'image/offload').length, 1);
});
test('replay-only registration never handles image pressure by appending new offloads', async t => {
  const ctx = new Context(); await ctx.plugin(SessionStore); await ctx.plugin(replayOnly); t.after(() => ctx.fiber.dispose());
  const session = history('no-new-offload', false), before = JSON.stringify(session.snapshotEvents());
  const fallback = { kind: 'propagate' };
  const result = await ctx.waterfall('agent/request-error', { agent: { session }, failure: { code: 'IMAGE_OFFLOAD_REQUIRED', offloadImages: 1 }, signal: new AbortController().signal }, () => fallback);
  assert.equal(result, fallback); assert.equal(JSON.stringify(session.snapshotEvents()), before);
});
