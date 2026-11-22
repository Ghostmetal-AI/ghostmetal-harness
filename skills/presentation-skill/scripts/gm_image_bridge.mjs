// Share the Harness client's bounded safe reconnects, PNG validation and durable
// recovery. Unknown paid requests are never automatically generated again.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {routeImage} from '../../../plugins/ghostmetal-images/router.js';
import {readImagePreference} from '../../../plugins/ghostmetal-images/preferences.js';
import {readCatalog,catalogPath,imageModels} from '../../../plugins/ghostmetal-model-catalog/catalog.mjs';

export function selectSize(formats, requested = 'auto') {
  if (requested !== 'auto') return requested;
  const candidates = formats.map(item => {
    const match = /^(\d+)x(\d+)$/.exec(item.size ?? '');
    if (!match) return null;
    const width = Number(match[1]), height = Number(match[2]);
    return {size: item.size, score: Math.abs(Math.log((width / height) / (16 / 9))), area: width * height};
  }).filter(Boolean).sort((a, b) => a.score - b.score || b.area - a.area);
  if (!candidates.length) throw new Error('The image model has no supported output sizes.');
  return candidates[0].size;
}

export async function runRequest(request, client) {
  if (!request || typeof request !== 'object') throw new Error('Invalid image bridge request.');
  if (request.action === 'models') return {models: await client.listImageModels({timeoutMs:30000})};
  if (request.action === 'recover') {
    if (typeof request.outputDir !== 'string' || !path.isAbsolute(request.outputDir)) throw new Error('An absolute image output directory is required.');
    return client.recoverImages(request.requestId, {outputDir:request.outputDir});
  }
  if (!['generate', 'edit', 'quote'].includes(request.action)) throw new Error('Unsupported image bridge action.');
  // Preflight must not consume a second full rendering budget before generation.
  const models = await client.listImageModels({timeoutMs:30000});
  const sessionId = request.sessionId ?? process.env.DSH_SESSION_ID;
  const preference = await readImagePreference(sessionId);
  const route = routeImage(request,models,{preference,editing:request.action==='edit',aspectRatio:16/9});
  const entry = models.find(item => item.id === route.args.model);
  const args = {model:entry.id, size: selectSize(entry.image_formats, request.size || 'auto'), n: 1};
  const options = {...(sessionId ? {sessionId} : {})};
  for (const name of ['prompt', 'negative_prompt', 'seed', 'num_inference_steps', 'true_cfg_scale']) {
    if (request[name] !== undefined) args[name] = request[name];
  }
  if (request.action === 'quote') return sessionId ? client.quoteImages(args,options) : client.quoteImages(args);
  if (typeof request.outputDir !== 'string' || !path.isAbsolute(request.outputDir)) {
    throw new Error('An absolute image output directory is required.');
  }
  if (request.action === 'edit') {
    args.imagePath = request.imagePath;
    return client.editImages(args, {outputDir: request.outputDir,...options});
  }
  return client.generateImages(args, {outputDir: request.outputDir,...options});
}

export function bridgeError(error) {
  const isImageError = error?.name === 'ImageApiError' || error?.name === 'ImageRoutingError';
  const safe = isImageError ? error.message :
    ['Invalid image bridge request.', 'Unsupported image bridge action.',
     'The image model has no supported output sizes.',
     'The requested image model is absent from the live catalog.',
     'An absolute image output directory is required.',
     'Image bridge request is too large.'].includes(error?.message) ? error.message :
    'GhostMetal image bridge failed. No generation was repeated.';
  return {message:safe, code:isImageError && typeof error.code === 'string' ? error.code : 'IMAGE_BRIDGE_FAILED',
    retryable:!!(isImageError && error.retryable), outcomeUnknown:!isImageError || !!error.outcomeUnknown,
    ...(isImageError && typeof error.recoveryId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(error.recoveryId) ? {recoveryId:error.recoveryId} : {})};
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 250000) throw new Error('Image bridge request is too large.');
  }
  const directory = path.dirname(fileURLToPath(import.meta.url));
  const apiPath = path.resolve(directory, '../../../plugins/ghostmetal-images/image-api.js');
  const {createImageClient} = await import(pathToFileURL(apiPath).href);
  return runRequest(JSON.parse(raw), createImageClient({getCatalog:async()=>{
    const saved=await readCatalog(catalogPath());
    return saved ? imageModels(saved.models) : undefined;
  }}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(result => process.stdout.write(JSON.stringify(result) + '\n')).catch(error => {
    const safe = bridgeError(error);
    process.stdout.write(JSON.stringify({error:safe}) + '\n');
    process.stderr.write(safe.message + '\n');
    process.exitCode = 1;
  });
}
