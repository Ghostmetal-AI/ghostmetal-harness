import { mkdir, open, readFile, realpath, stat, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {routeImage, ImageRoutingError, imagePriceFields} from './router.js';
import {readImagePreference} from './preferences.js';

// Provider contract: https://ghostmetal.io/docs (Image API), 2026-10-12.
export const DEFAULT_IMAGE_MODEL = 'auto';
export const DEFAULT_TIMEOUT_MS = 600_000;
export const DEFAULT_MAX_RETRIES = 5;
const API_BASE = 'https://api.ghostmetal.io/v1';
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ARG_KEYS = new Set(['prompt', 'model', 'size', 'n', 'negative_prompt', 'seed',
  'num_inference_steps', 'true_cfg_scale', 'imagePath', 'imageBytes', 'mediaType', 'filename']);

export class ImageApiError extends Error {
  constructor(message, code, status, details = {}) {
    super(message);
    this.name = 'ImageApiError';
    this.code = code;
    if (status !== undefined) this.status = status;
    Object.assign(this, details);
  }
}

function invalid(message) {
  throw new ImageApiError(message, 'INVALID_IMAGE_ARGUMENT');
}

function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

export function validateImageArgs(args, { requirePrompt = true } = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) invalid('Image arguments must be an object.');
  for (const key of Object.keys(args)) if (!ARG_KEYS.has(key)) invalid('Unsupported image argument.');
  if (requirePrompt || args.prompt !== undefined) {
    if (typeof args.prompt !== 'string' || !args.prompt.trim() || args.prompt.length > 100_000) {
      invalid('prompt must be a nonempty string of at most 100000 characters.');
    }
  }
  const model = args.model ?? DEFAULT_IMAGE_MODEL;
  if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model)) invalid('Invalid image model ID.');
  const size = args.size ?? 'auto';
  if (typeof size !== 'string' || (size !== 'auto' && !/^\d{2,5}x\d{2,5}$/.test(size))) invalid('size must use WIDTHxHEIGHT format or auto.');
  const payload = { model, size, n: integer(args.n ?? 1, 'n', 1, 3) };
  if (args.prompt !== undefined) payload.prompt = args.prompt;
  if (args.negative_prompt !== undefined) {
    if (typeof args.negative_prompt !== 'string' || args.negative_prompt.length > 100_000) invalid('negative_prompt must be a string of at most 100000 characters.');
    payload.negative_prompt = args.negative_prompt;
  }
  if (args.seed !== undefined) payload.seed = integer(args.seed, 'seed', 0, Number.MAX_SAFE_INTEGER);
  if (args.num_inference_steps !== undefined) payload.num_inference_steps = integer(args.num_inference_steps, 'num_inference_steps', 1, 60);
  if (args.true_cfg_scale !== undefined) {
    if (typeof args.true_cfg_scale !== 'number' || !Number.isFinite(args.true_cfg_scale) || args.true_cfg_scale <= 0) invalid('true_cfg_scale must be a positive finite number.');
    payload.true_cfg_scale = args.true_cfg_scale;
  } else if (args.negative_prompt?.trim()) {
    payload.true_cfg_scale = 2;
  }
  return payload;
}

function identifyImage(bytes) {
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('ascii', 12, 16) === 'IHDR') {
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!width || !height || width > 32768 || height > 32768) invalid('PNG dimensions are invalid.');
    return { mediaType: 'image/png', width, height };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9) return { mediaType: 'image/jpeg' };
  if (bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return { mediaType: 'image/webp' };
  invalid('Source image must contain PNG, JPEG, or WebP bytes.');
}

async function sourceImage(args) {
  if ((args.imagePath !== undefined) === (args.imageBytes !== undefined)) invalid('Provide exactly one imagePath or imageBytes for editing.');
  let bytes, filename;
  if (args.imageBytes !== undefined) {
    if (!(args.imageBytes instanceof Uint8Array)) invalid('imageBytes must be a Buffer or Uint8Array.');
    if (!args.imageBytes.byteLength || args.imageBytes.byteLength > MAX_SOURCE_BYTES) invalid('Source image must be nonempty and no larger than 20 MiB.');
    bytes = Buffer.from(args.imageBytes);
    if (args.filename !== undefined && (typeof args.filename !== 'string' || !args.filename.trim() || /[\r\n\0]/.test(args.filename))) invalid('Invalid image filename.');
    filename = path.basename(args.filename ?? 'source-image');
  } else {
    if (typeof args.imagePath !== 'string' || !path.isAbsolute(args.imagePath)) invalid('imagePath must be an absolute local path.');
    try {
      const resolved = await realpath(args.imagePath);
      const info = await stat(resolved);
      if (!info.isFile() || !info.size || info.size > MAX_SOURCE_BYTES) invalid('Source image must be a regular nonempty file no larger than 20 MiB.');
      bytes = await readFile(resolved);
      // Recheck after the read: the source may have changed between stat and read.
      if (!bytes.length || bytes.length > MAX_SOURCE_BYTES) invalid('Source image must be nonempty and no larger than 20 MiB.');
      filename = path.basename(resolved);
    } catch (error) {
      if (error instanceof ImageApiError) throw error;
      throw new ImageApiError('Cannot read source image.', 'IMAGE_SOURCE_READ_FAILED');
    }
  }
  const image = identifyImage(bytes);
  if (args.mediaType !== undefined && args.mediaType !== image.mediaType) invalid('mediaType does not match source image bytes.');
  return { bytes, filename, ...image };
}

function requestScope(options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  integer(timeoutMs, 'timeoutMs', 1, DEFAULT_TIMEOUT_MS);
  if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) invalid('signal must be an AbortSignal.');
  const timeout = AbortSignal.timeout(timeoutMs);
  return { signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout };
}

// These errors happen before a TCP connection is established. Reset/read/write
// errors are deliberately absent: the server may already be rendering an image.
const NOT_SENT_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);
function definitelyNotSent(error) {
  if (!error || typeof error !== 'object') return false;
  if (Array.isArray(error.errors) && error.errors.length) return error.errors.every(definitelyNotSent);
  if (typeof error.code === 'string') return NOT_SENT_CODES.has(error.code);
  return error.cause ? definitelyNotSent(error.cause) : false;
}
const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  signal?.throwIfAborted();
  const timer = setTimeout(done, ms);
  function done() { signal?.removeEventListener('abort', abort); resolve(); }
  function abort() { clearTimeout(timer); reject(signal.reason); }
  signal?.addEventListener('abort', abort, { once: true });
});

async function boundedBytes(response, maxBytes) {
  const length = response.headers.get('content-length');
  if (length && Number(length) > maxBytes) {
    await response.body?.cancel();
    throw new ImageApiError('Image API response exceeds the local size limit.', 'IMAGE_RESPONSE_TOO_LARGE');
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const parts = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ImageApiError('Image API response exceeds the local size limit.', 'IMAGE_RESPONSE_TOO_LARGE');
      }
      parts.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts, total);
}

async function resolveApiKey(getApiKey) {
  const key = typeof getApiKey === 'function' ? await getApiKey() : process.env.GHOSTMETAL_API_KEY;
  if (typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)) throw new ImageApiError('GHOSTMETAL_API_KEY is not configured.', 'IMAGE_API_KEY_MISSING');
  return key.trim();
}

function numericUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const safe = {};
  for (const [key, item] of Object.entries(value)) if (/^[a-z_]{1,64}$/.test(key) && typeof item === 'number' && Number.isFinite(item)) safe[key] = item;
  return Object.keys(safe).length ? safe : undefined;
}

export function createImageClient({ fetch: fetchImpl = globalThis.fetch, sleep = defaultSleep, random = Math.random,
  maxRetries = DEFAULT_MAX_RETRIES, getPreference = readImagePreference, getCatalog, getApiKey } = {}) {
  if (typeof fetchImpl !== 'function') invalid('A fetch implementation is required.');
  integer(maxRetries, 'maxRetries', 0, 8);
  let catalogCache;
  const requestCatalogs = new WeakMap();

  async function request(url, { method = 'GET', body, contentType, signal, nonBillable = false, maxBytes = 2 * 1024 * 1024 } = {}) {
    const key = await resolveApiKey(getApiKey);
    const safe = method === 'GET' || nonBillable;
    let retryAfter = 0, possiblySent = false;
    for (let attempt = 0; ; attempt++) {
      if (attempt) {
        const delay = Math.max(retryAfter, Math.round(Math.min(12_000, 1000 * 2 ** (attempt - 1)) * (0.8 + random() * 0.4)));
        try { await sleep(delay, signal); } catch { throw interrupted(); }
      }
      try {
      signal?.throwIfAborted();
      const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
      if (contentType) headers['Content-Type'] = contentType;
      possiblySent = !safe;
      const response = await fetchImpl(url, { method, body, headers, signal, redirect: 'error' });
      if (!response.ok) {
        if (response.status === 429) possiblySent = false;
        const header = response.headers.get('retry-after');
        retryAfter = Math.min(60_000, Math.max(0, Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now())) || 0;
        await response.body?.cancel();
        if (attempt < maxRetries && (response.status === 429 || (safe && [408, 500, 502, 503, 504].includes(response.status)))) continue;
        const details = { 401: 'authentication failed', 402: 'insufficient credits', 403: 'access denied', 429: 'rate limit reached' };
        throw new ImageApiError(`GhostMetal Image API HTTP ${response.status}${details[response.status] ? `: ${details[response.status]}` : ''}. ${attempt ? 'Safe reconnect attempts exhausted.' : 'Request was not retried.'}`, 'IMAGE_API_HTTP_ERROR', response.status,
          { retryable: response.status === 429 || (safe && (response.status === 408 || response.status >= 500)), outcomeUnknown: !safe && (response.status === 408 || response.status >= 500) });
      }
      return await boundedBytes(response, maxBytes);
      } catch (error) {
      if (error instanceof ImageApiError) {
        // A local response limit is not evidence that the paid operation failed
        // on the server. Preserve explicit HTTP classifications above.
        if (error.outcomeUnknown === undefined) {
          error.outcomeUnknown = possiblySent;
          error.retryable = false;
        }
        throw error;
      }
      const notSent = definitelyNotSent(error);
      if (notSent) possiblySent = false;
      if (signal?.aborted) throw interrupted();
      if (attempt < maxRetries && (safe || notSent)) { retryAfter = 0; continue; }
      // Do not expose fetch errors, response bodies, URLs, credentials or image bytes.
      throw new ImageApiError(`${!safe && !notSent ? 'Image API connection failed; server outcome may be unknown.' : 'Image API connection failed before a result was received.'} ${attempt ? 'Safe reconnect attempts exhausted.' : 'Request was not retried.'}`, 'IMAGE_API_CONNECTION_FAILED', undefined,
        { retryable: safe || notSent, outcomeUnknown: !safe && !notSent });
      }
    }
    function interrupted() {
      const timedOut = signal?.reason?.name === 'TimeoutError';
      return new ImageApiError(`${timedOut ? 'Image request timed out.' : 'Image request was interrupted.'}${possiblySent ? ' Server outcome may be unknown; generation was not retried.' : ''}`,
        timedOut ? 'IMAGE_API_TIMEOUT' : 'IMAGE_API_INTERRUPTED', undefined, { retryable: !possiblySent, outcomeUnknown: possiblySent });
    }
  }

  async function jsonRequest(endpoint, options = {}) {
    const bytes = await request(`${API_BASE}${endpoint}`, options);
    try {
      return JSON.parse(bytes.toString('utf8'));
    } catch {
      const paid = (options.method ?? 'GET') !== 'GET' && !options.nonBillable;
      throw new ImageApiError('Image API returned invalid JSON. Request was not retried.', 'IMAGE_API_INVALID_RESPONSE', undefined,
        { retryable: false, outcomeUnknown: paid });
    }
  }

  async function listImageModels(options = {}) {
    if(getCatalog){
      const shared=await getCatalog();
      if(shared!==undefined){
        // Snapshot each request: later background refreshes must not change a
        // prepared operation, while the next operation sees fresh availability.
        const models=structuredClone(shared);
        catalogCache={time:Date.now(),models};return models;
      }
    }
    const { signal } = requestScope(options);
    const response = await jsonRequest('/models', { signal });
    if (!Array.isArray(response?.data)) throw new ImageApiError('Image model catalog is invalid.', 'IMAGE_API_INVALID_RESPONSE');
    const models = response.data.filter(model => model && typeof model.id === 'string' &&
      (model.kind === 'image_generation' || model.capabilities?.image_generation || model.architecture?.output_modalities?.includes('image')))
      .map(model => ({
        id: model.id,
        image_formats: Array.isArray(model.image_formats) ? model.image_formats.filter(item => item && typeof item.size === 'string').map(({ size, aspect_ratio, resolution }) => ({ size, aspect_ratio, resolution })) : [],
        capabilities: { image_generation: model.capabilities?.image_generation !== false && (model.kind === 'image_generation' || model.capabilities?.image_generation === true || model.architecture?.output_modalities?.includes('image') === true), image_editing: model.capabilities?.image_editing === true },
        supported_parameters: Array.isArray(model.supported_parameters) ? model.supported_parameters.filter(item => typeof item === 'string') : [],
        availability: model.availability?.state,
        ...imagePriceFields(model.pricing),
      }));
    catalogCache = { time: Date.now(), models };
    return models;
  }

  async function validateCatalog(payload, editing, signal, snapshot) {
    const models = snapshot ?? (catalogCache && Date.now() - catalogCache.time < 60_000 ? catalogCache.models : await listImageModels({ signal }));
    const model = models.find(item => item.id === payload.model);
    if (!model) invalid('Image model is absent from the live provider catalog.');
    if (model.availability && model.availability !== 'available') invalid('Image model is currently unavailable.');
    if (editing && !model.capabilities.image_editing) invalid('Selected image model does not support editing.');
    if (!model.image_formats.some(item => item.size === payload.size)) invalid('size is absent from the selected model image_formats. Call listImageModels for valid sizes.');
  }

  async function resolveImageRequest(args, options = {}) {
    // Validate caller fields before fetching; route only metadata, never another LLM.
    const payload = validateImageArgs(args, {requirePrompt: options.requirePrompt !== false});
    const {signal} = requestScope(options);
    const models = !getCatalog && catalogCache && Date.now() - catalogCache.time < 60_000 ? catalogCache.models : await listImageModels({signal,timeoutMs:30000});
    try {
      const preference = await getPreference(options.sessionId);
      const routed=routeImage(payload, models, {editing: !!options.editing, preference, aspectRatio: options.aspectRatio ?? 1});
      requestCatalogs.set(routed,models);
      return routed;
    } catch (error) {
      if (error instanceof ImageRoutingError) throw new ImageApiError(error.message,error.code,undefined,
        {outcomeUnknown:false,retryable:false,alternatives:error.alternatives});
      throw error;
    }
  }

  async function outputDirectory(outputDir) {
    if (typeof outputDir !== 'string' || !path.isAbsolute(outputDir)) invalid('outputDir must be an absolute local path.');
    try {
      await mkdir(outputDir, { recursive: true });
      const directory = await realpath(outputDir);
      if (!(await stat(directory)).isDirectory()) invalid('outputDir must be a directory.');
      return directory;
    } catch (error) {
      if (error instanceof ImageApiError) throw error;
      throw new ImageApiError('Cannot prepare image output directory.', 'IMAGE_OUTPUT_WRITE_FAILED');
    }
  }

  async function imageBytes(item, signal) {
    if (typeof item?.b64_json === 'string') {
      const encoded = item.b64_json;
      if (!encoded || encoded.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new ImageApiError('Image API returned invalid or oversized base64 image data.', 'IMAGE_API_INVALID_RESPONSE');
      const bytes = Buffer.from(encoded, 'base64');
      if (bytes.toString('base64') !== encoded) throw new ImageApiError('Image API returned invalid base64 image data.', 'IMAGE_API_INVALID_RESPONSE');
      return bytes;
    }
    if (typeof item?.url !== 'string') throw new ImageApiError('Image API response contains no image output.', 'IMAGE_API_INVALID_RESPONSE');
    let url;
    try { url = new URL(item.url, `${API_BASE}/`); } catch { throw new ImageApiError('Image API returned an invalid image URL.', 'IMAGE_API_INVALID_RESPONSE'); }
    if (url.origin !== new URL(API_BASE).origin || url.username || url.password || !url.pathname.startsWith('/v1/images/files/') || url.hash) throw new ImageApiError('Image API returned an untrusted image URL; bearer credentials were not sent.', 'IMAGE_API_UNTRUSTED_URL');
    return request(url.href, { signal, maxBytes: MAX_IMAGE_BYTES });
  }

  async function saveImages(response, payload, directory, signal, requestId = randomUUID()) {
    if (!Array.isArray(response?.data) || response.data.length !== payload.n) throw new ImageApiError('Image API returned an unexpected image count. Generation was not retried.', 'IMAGE_API_INVALID_RESPONSE');
    const decoded = [];
    for (const item of response.data) {
      const bytes = await imageBytes(item, signal);
      let image;
      try { image = identifyImage(bytes); } catch { throw new ImageApiError('Image API returned invalid image bytes. Generation was not retried.', 'IMAGE_API_INVALID_RESPONSE'); }
      if (image.mediaType !== 'image/png') throw new ImageApiError('Image API did not return the requested PNG output. Generation was not retried.', 'IMAGE_API_INVALID_RESPONSE');
      decoded.push({ bytes, image, revised_prompt: typeof item.revised_prompt === 'string' ? item.revised_prompt.slice(0, 100_000) : undefined });
    }
    const files = [];
    for (const [index, item] of decoded.entries()) {
      const filename = `ghostmetal-${requestId}-${index + 1}.png`;
      const target = path.join(directory, filename);
      let handle;
      try {
        handle = await open(target, 'wx', 0o600);
        await handle.writeFile(item.bytes);
      } catch (error) {
        if (error?.code === 'EEXIST') {
          try {
            // Recovery is idempotent, but never overwrite a file the user edited.
            if (!Buffer.compare(await readFile(target), item.bytes)) {
              files.push({ path: target, bytes: item.bytes.length, ...item.image,
                ...(item.revised_prompt !== undefined ? { revised_prompt: item.revised_prompt } : {}) });
              continue;
            }
          } catch { /* Return the same bounded error as other output failures. */ }
        }
        throw new ImageApiError('Image generation completed, but saving the local PNG failed. Generation was not retried.', 'IMAGE_OUTPUT_WRITE_FAILED');
      } finally {
        await handle?.close();
      }
      files.push({ path: target, bytes: item.bytes.length, ...item.image,
        ...(item.revised_prompt !== undefined ? { revised_prompt: item.revised_prompt } : {}) });
    }
    return { model: payload.model, requestId, ...(typeof response.created === 'number' ? { created: response.created } : {}), files,
      ...(numericUsage(response.usage) ? { usage: numericUsage(response.usage) } : {}) };
  }

  async function saveReceipt(directory, receipt) {
    const folder = path.join(directory, '.image-recovery');
    await mkdir(folder, { recursive: true });
    const target = path.join(folder, `${receipt.requestId}.json`);
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(receipt), { mode: 0o600 });
    await rename(temporary, target);
  }

  async function finishGeneration(response, payload, directory, signal) {
    const requestId = randomUUID();
    const receipt = { version: 1, requestId, model: payload.model, n: payload.n, receivedAt: new Date().toISOString(), response };
    // The response is durable before decoding/downloading. A dropped download or
    // interrupted local save can be recovered without another paid POST.
    let persisted = false;
    try { await saveReceipt(directory, receipt); persisted = true; } catch { /* Still try to preserve the PNG. */ }
    try {
      return await saveImages(response, payload, directory, signal, requestId);
    } catch (error) {
      if (persisted && error instanceof ImageApiError) {
        error.recoveryId = requestId;
        error.outcomeUnknown = false;
        error.message += ` The completed response is saved locally; use recover_image with request_id ${requestId}.`;
      }
      throw error;
    }
  }

  async function recoverImages(requestId, options = {}) {
    if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) invalid('request_id must be an image recovery UUID.');
    const { signal } = requestScope(options);
    const directory = await outputDirectory(options.outputDir);
    const target = path.join(directory, '.image-recovery', `${requestId}.json`);
    let receipt;
    try {
      if ((await stat(target)).size > Math.ceil(MAX_IMAGE_BYTES * 5 * 4 / 3) + 2 * 1024 * 1024) throw new Error();
      receipt = JSON.parse(await readFile(target, 'utf8'));
      if (receipt.version !== 1 || receipt.requestId !== requestId || typeof receipt.model !== 'string') throw new Error();
      integer(receipt.n, 'n', 1, 5); // Read older completed receipts losslessly; new requests are limited to 3.
    } catch {
      throw new ImageApiError('No valid completed image response was found for this request in this workspace.', 'IMAGE_RECOVERY_NOT_FOUND');
    }
    try {
      return await saveImages(receipt.response, { model: receipt.model, n: receipt.n }, directory, signal, requestId);
    } catch (error) {
      if (error instanceof ImageApiError) { error.recoveryId = requestId; error.outcomeUnknown = false; }
      throw error;
    }
  }

  async function generateImages(args, options = {}) {
    const {signal} = requestScope(options);
    const routed = await resolveImageRequest(args, {...options,signal}), payload = routed.args;
    if (args.imagePath !== undefined || args.imageBytes !== undefined || args.mediaType !== undefined || args.filename !== undefined) invalid('Source image arguments apply only to editing.');
    const directory = await outputDirectory(options.outputDir);
    await validateCatalog(payload, false, signal, requestCatalogs.get(routed));
    const response = await jsonRequest('/images/generations', { method: 'POST', contentType: 'application/json',
      body: JSON.stringify({ ...payload, response_format: 'b64_json', output_format: 'png' }), signal,
      maxBytes: Math.ceil(MAX_IMAGE_BYTES * payload.n * 4 / 3) + 1024 * 1024 });
    return {...await finishGeneration(response, payload, directory, signal), routing:routed.decision};
  }

  async function editImages(args, options = {}) {
    const {signal} = requestScope(options);
    const routed = await resolveImageRequest(args, {...options,signal,editing:true}), payload = routed.args;
    const source = await sourceImage(args);
    const directory = await outputDirectory(options.outputDir);
    await validateCatalog(payload, true, signal, requestCatalogs.get(routed));
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...payload, response_format: 'b64_json', output_format: 'png' })) form.set(key, String(value));
    form.set('image', new Blob([source.bytes], { type: source.mediaType }), source.filename);
    const response = await jsonRequest('/images/edits', { method: 'POST', body: form, signal,
      maxBytes: Math.ceil(MAX_IMAGE_BYTES * payload.n * 4 / 3) + 1024 * 1024 });
    return {...await finishGeneration(response, payload, directory, signal), routing:routed.decision};
  }

  async function quoteImages(args = {}, options = {}) {
    const {signal} = requestScope(options);
    const routed = await resolveImageRequest(args, {...options,signal,requirePrompt:false}), payload = routed.args;
    // The live quote endpoint currently shares generation's required-prompt
    // validator, even though only model/size/n affect the price estimate.
    payload.prompt ??= 'Image price estimate.';
    await validateCatalog(payload, false, signal, requestCatalogs.get(routed));
    const response = await jsonRequest('/images/quote', { method: 'POST', nonBillable: true, contentType: 'application/json', body: JSON.stringify(payload), signal });
    // Quote shapes can evolve; retain ordinary price fields, never image/token payloads.
    const scrub = value => {
      if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
      if (typeof value === 'string') return value.length <= 1024 && !/gm1_|Bearer\s|data:|https?:\/\//i.test(value) ? value : undefined;
      if (Array.isArray(value)) return value.slice(0, 100).map(scrub);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !/token|key|secret|b64|url|prompt/i.test(key)).map(([key, item]) => [key, scrub(item)]).filter(([, item]) => item !== undefined));
    };
    return { model: payload.model, size: payload.size, n: payload.n, quote: scrub(response), routing:routed.decision };
  }

  return { generateImages, editImages, recoverImages, quoteImages, listImageModels, resolveImageRequest };
}

const defaultClient = createImageClient();
export const { generateImages, editImages, recoverImages, quoteImages, listImageModels, resolveImageRequest } = defaultClient;
