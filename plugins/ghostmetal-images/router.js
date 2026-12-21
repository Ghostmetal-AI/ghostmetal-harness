// One deterministic routing policy for chat tools, UI and the presentation bridge.
// No prompt is sent to a classifier and no second paid request is issued here.
export const AUTO_MODEL = 'auto';
export const ROUTER_VERSION = 1;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
export class ImageRoutingError extends Error {
  constructor(message, code, alternatives = []) {
    super(message); this.name = 'ImageRoutingError'; this.code = code;
    this.alternatives = alternatives; this.retryable = false; this.outcomeUnknown = false;
  }
}
export function validModelId(value) { return typeof value === 'string' && ID.test(value) && !/^(?:gm1_|sk[-_]|ghp_|github_pat_|xox[baprs]-)/i.test(value); }
export function imageIntent(prompt = '') {
  // Hints only: these are provisional product preferences, not benchmark claims.
  return /\b(?:poster|flyer|typography|infographic)\b|постер|афиш|плакат|типограф|инфограф/iu.test(prompt) ? 'poster' : 'general';
}
function formats(model) { return (model.image_formats ?? []).filter(x => /^\d{2,5}x\d{2,5}$/.test(x.size ?? '')); }
function available(model) { return !model.availability || (typeof model.availability === 'object' ? model.availability.state : model.availability) === 'available'; }
function priceValue(value) {
  if (typeof value === 'string' && (!/^\d+(?:\.\d+)?$/.test(value) || value.length > 64)) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
// Preserve any advertised denomination. An absent denomination identifies the
// provider's same pricing.image column; it is never equated with an explicit
// currency/unit. Malformed metadata cannot become a free/zero-price offer.
export function imagePriceMetadata(pricing) {
  if (priceValue(pricing?.image) === null) return {};
  for (const field of ['currency', 'unit']) {
    if (pricing[field] !== undefined && (typeof pricing[field] !== 'string' || !/^[A-Za-z][A-Za-z0-9_/-]{0,31}$/.test(pricing[field]))) return {};
  }
  return {image: pricing.image, ...Object.fromEntries(['currency', 'unit'].filter(field => pricing[field] !== undefined).map(field => [field, pricing[field]]))};
}
export function imagePriceFields(pricing) {
  const safe = imagePriceMetadata(pricing);
  return safe.image === undefined ? {} : {image_price: safe.image, image_price_unit: JSON.stringify([safe.currency ?? null, safe.unit ?? null])};
}
function price(model) {
  const amount = priceValue(model.image_price);
  return amount === null ? null : {amount, unit: model.image_price_unit ?? '[null,null]'};
}
function supported(model, args, editing) {
  if (!available(model) || !formats(model).length) return false;
  if (editing && model.capabilities?.image_editing !== true) return false;
  if (!editing && model.capabilities?.image_generation !== true) return false;
  if (args.size && args.size !== 'auto' && !formats(model).some(x => x.size === args.size)) return false;
  // An omitted supported_parameters field is legacy/unknown, not an empty allowlist.
  if (Array.isArray(model.supported_parameters) && model.supported_parameters.length) {
    for (const key of ['negative_prompt', 'seed', 'num_inference_steps', 'true_cfg_scale']) {
      if (args[key] !== undefined && !model.supported_parameters.includes(key)) return false;
    }
  }
  return true;
}
export function chooseImageSize(model, requested = 'auto', aspectRatio = 1) {
  if (requested !== 'auto') return requested;
  const list = formats(model).map(x => {
    const [w,h] = x.size.split('x').map(Number);
    return {...x, ratio: Math.abs(Math.log(w / h / aspectRatio)), area: Math.abs(w * h - 1024 * 1024)};
  }).sort((a,b) => a.ratio - b.ratio || a.area - b.area || a.size.localeCompare(b.size));
  if (!list.length) throw new ImageRoutingError('У модели нет доступных размеров изображения.', 'IMAGE_NO_SUPPORTED_SIZE');
  return list[0].size;
}
export function routeImage(args, catalog, {editing = false, preference = 'auto', aspectRatio = 1} = {}) {
  if (!validModelId(preference) || (args.model !== undefined && !validModelId(args.model))) throw new ImageRoutingError('Некорректный идентификатор модели изображения.', 'IMAGE_INVALID_MODEL');
  const compatible = catalog.filter(m => validModelId(m.id) && supported(m,args,editing));
  const alternatives = compatible.map(m => m.id).slice(0, 20);
  // A manual UI preference is authoritative; a model tool call cannot replace it.
  if (preference !== AUTO_MODEL && args.model && args.model !== AUTO_MODEL && args.model !== preference) {
    throw new ImageRoutingError(`Выбрана модель ${preference}. Запрос другой модели не выполнен. Измените выбор в меню изображений.`, 'IMAGE_MANUAL_SELECTION_CONFLICT', alternatives);
  }
  const requested = preference !== AUTO_MODEL ? preference : args.model ?? AUTO_MODEL;
  const intent = imageIntent(args.prompt);
  let selected;
  if (requested !== AUTO_MODEL) {
    selected = compatible.find(m => m.id === requested);
    if (!selected) throw new ImageRoutingError(`Модель ${requested} недоступна или не поддерживает эту операцию, размер или параметры. Выберите совместимую модель в меню изображений.`, 'IMAGE_MANUAL_MODEL_UNAVAILABLE', alternatives);
  } else {
    // Balanced conservative policy. Capability gates are verified; quality hints
    // are provisional until measured. No invented latency numbers or NSFW bypass.
    const rank = m => intent === 'poster' && /^moss(?:[-_/]|$)/i.test(m.id) ? 0 : m.is_default_image === true ? 1 : /^qwen-image-2\.1$/i.test(m.id) ? 2 : 3;
    const ranked = [...compatible].sort((a,b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
    const best = ranked.filter(model => rank(model) === rank(ranked[0] ?? {id:''}));
    const prices = best.map(price);
    // Comparing prices pairwise alongside unknown or differently denominated
    // entries gives a non-transitive sort. Only price a comparable best-rank
    // group; otherwise retain the deterministic name tie-break, not zero cost.
    if (prices.length && prices.every(value => value !== null && value.unit === prices[0]?.unit)) {
      best.sort((a,b) => price(a).amount - price(b).amount || a.id.localeCompare(b.id));
    }
    selected = best[0];
    if (!selected) throw new ImageRoutingError('Нет доступной модели для этой операции, размера и параметров. Платный запрос не отправлен.', 'IMAGE_NO_COMPATIBLE_MODEL');
  }
  const size = chooseImageSize(selected, args.size ?? 'auto', aspectRatio);
  return {args: {...args, model: selected.id, size}, decision: {
    version: ROUTER_VERSION, mode: requested === AUTO_MODEL ? 'auto' : 'manual', model: selected.id,
    operation: editing ? 'edit' : 'generate', intent, size,
    basis: requested === AUTO_MODEL ? 'capabilities-and-provisional-balanced-policy' : 'explicit-selection',
    qualityRanking: 'provisional',
  }};
}
