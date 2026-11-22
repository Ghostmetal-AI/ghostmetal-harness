import { imageOffloadProjection } from '@deepseek-ai/dsh-compaction-image-offload/projection';

export const name = 'ghostmetal-image-replay';
export const inject = ['sessions'];

// Interpret already recorded historical decisions. Deliberately do not import
// the offload executor or register agent/request-error or summary-error hooks.
export function apply(ctx) {
  ctx.sessions.registerMessageProjection(imageOffloadProjection);
}
