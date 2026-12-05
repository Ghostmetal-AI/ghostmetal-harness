import path from 'node:path';
import fs from 'node:fs/promises';
import {createImageClient, ImageApiError, DEFAULT_TIMEOUT_MS} from './image-api.js';
import {ImagePreferences, preferencePath} from './preferences.js';
import {imageHistoryDefinition, imageFromDerivedMessages} from './image-history.js';

export const name = 'ghostmetal-images';
export const inject = ['tools', 'attachments', 'systemPrompt', 'fs'];

const properties = {
  prompt: {type: 'string', description: 'Describe the desired image or changes. Be specific about subject, composition, style and any exact text.'},
  model: {type: 'string', description: 'Image model ID or auto. Leave omitted unless the user named a model. A manual selection in the image menu takes priority and cannot be silently replaced. Use image_models for the current catalog.'},
  size: {type: 'string', description: 'Supported width x height, e.g. 1024x1024, 1344x768, 768x1344, or auto (default). Auto selects a supported size.'},
  n: {type: 'integer', minimum:1, maximum:3, description: 'Number of images from 1 to 3. Defaults to 1.'},
  negative_prompt: {type: 'string', description: 'Optional features to avoid; effective when true_cfg_scale > 1.'},
  seed: {type: 'integer', description: 'Optional reproducibility seed.'},
  num_inference_steps: {type: 'integer', description: 'Optional sampling steps, from 1 to 60.'},
  true_cfg_scale: {type: 'number', description: 'Optional guidance scale. Nonempty negative_prompt defaults this to 2; explicit 1 disables negative guidance.'}
};

const refSchema = {
  type: 'object', additionalProperties: false,
  required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
  properties: {
    attachmentId: {type: 'string'}, mediaType: {type: 'string'}, bytes: {type: 'integer'},
    width: {type: 'integer'}, height: {type: 'integer'}, name: {type: 'string'},
    originalDimensions: {type: 'object', additionalProperties: false, required: ['width','height'], properties: {width:{type:'integer'},height:{type:'integer'}}}
  }
};
const imageOutput = {
  schema: {
    type: 'object', additionalProperties: false, required: ['model', 'files'],
    properties: {
      model: {type: 'string'},
      status: {type: 'string', enum: ['failed']},
      error: {type: 'object', additionalProperties: false, required: ['code', 'message', 'retryable', 'outcome_unknown'], properties: {
        code: {type:'string'}, message: {type:'string'}, retryable: {type:'boolean'}, outcome_unknown: {type:'boolean'}, recovery_id: {type:'string'}, alternatives:{type:'array',items:{type:'string'}}
      }},
      files: {type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['path', 'bytes', 'image'],
        properties: {path:{type:'string'},bytes:{type:'integer'},image:refSchema,revised_prompt:{type:'string'}}
      }}
    }
  },
  render(_args, value) {
    if (value.status === 'failed') return [{type:'text', text: `Image operation did not complete: ${JSON.stringify(value.error)}\nContinue other useful work in this chat. Do not claim that the image succeeded. ${value.error.recovery_id ? 'Use recover_image with the recovery_id as request_id; it saves the existing response without another generation charge.' : value.error.outcome_unknown ? 'The provider outcome is unknown. Do not resubmit this paid generation automatically.' : value.error.retryable ? 'Safe reconnect attempts were already exhausted; do not loop the same request in this turn.' : 'Correct the reported issue before attempting this image operation again.'}`}];
    const markdown = value.files.map((file,i) => `![Изображение ${i+1}](<${file.path.replaceAll('\\','/')}>)`).join('\n\n');
    return [
      {type: 'text', text: `Images created with ${value.model} and saved permanently. Show the following Markdown in your final reply so the user can see the images:\n\n${markdown}`},
      ...value.files.map(file => ({type: 'image', attachment: file.image, offloaded: true}))
    ];
  }
};
const textOutput = {
  schema: {type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string'}}},
  render: (_args,value) => [{type:'text',text:value.text}]
};

export function apply(ctx, config = {}) {
  const preferences = new ImagePreferences(config.preferencesPath ?? preferencePath(config.stateDir));
  const {generateImages, editImages, recoverImages, quoteImages, listImageModels} = createImageClient({
    getPreference:async sessionId => (await preferences.status(sessionId)).effectiveModel,
    getCatalog:async()=>ctx.get?.('gmCatalog')?.images(),
    getApiKey:async()=>{
      const creds = ctx.get?.('credentials') ?? ctx.credentials;
      const resolved = await creds?.resolve?.('GHOSTMETAL_API_KEY');
      return resolved?.value ?? process.env.GHOSTMETAL_API_KEY;
    },
  });
  const latestImage = new WeakMap();
  let imageHistory, historyReady=Promise.resolve();
  const startup=[];
  function optional(names,install){
    // This Cordis fork accepts service names, not {required,optional} groups.
    // Optional capabilities own child fibers so CLI tools also load without UI.
    if(typeof ctx.inject==='function'){ctx.inject(names,install);return;}
    if(names.every(name=>ctx[name]))startup.push(install(ctx));
  }
  // Await the supported registry handle: it folds existing restored logs lazily,
  // unlike session/event, which is deliberately not replayed at session entry.
  optional(['sessionProjections'],function installImageHistory(historyCtx){
    let active=true;
    historyCtx.effect?.(()=>()=>{active=false;imageHistory=undefined;historyReady=Promise.resolve();},'image history handle');
    historyReady=import('zod').then(async({z})=>{
      const handle=await historyCtx.sessionProjections.register(imageHistoryDefinition(z));
      if(active)imageHistory=handle;
    });
    return historyReady;
  });
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message' || event.data?.source?.kind !== 'user') return;
    const content = event.data?.content;
    if (!Array.isArray(content)) return;
    const image=content.filter(part=>part.type==='image'&&part.attachment).at(-1);
    if (image) latestImage.set(session, image.attachment);
  });

  ctx.systemPrompt.section({
    name: 'ghostmetal:images', order: 80,
    text: 'For image requests (draw, create a picture, нарисуй, сгенерируй картинку), use generate_image. For edits, use edit_image with an existing image_path; if the user has just attached an image, omit image_path to edit that attachment. Leave model omitted for Auto unless the user names a model; the saved image-menu selection is authoritative. Auto is a provisional balanced policy, not a measured quality guarantee. Use one image unless requested otherwise. If a manual selection is incompatible, explain the error and offer the returned alternatives; never silently replace it. Do not send image-generation models to chat/completions. After success, show the exact Markdown image embeds from the tool in your final response; the absolute local paths remain available after temporary provider URLs expire. Use image_models to discover sizes and image_quote when the user asks about cost. Catalog pricing alone is not a final quote. The image tools already retry safe transient failures and wait up to ten minutes for rendering. A status=failed result is not a successful image: continue other useful work instead of stopping the chat. If error.recovery_id exists, call recover_image once with that request_id; it resumes the saved response without another paid generation. Do not loop retries after the internal budget is exhausted, and do not automatically resubmit an uncertain billed generation.'
  });

  async function outputDirectory(exec) {
    const cwd = exec.agent?.session.header.cwd;
    if (!cwd || !path.isAbsolute(cwd)) throw new Error('Image tools require a chat workspace.');
    return path.join(cwd, 'outputs', 'images');
  }
  async function storeResult(result, exec) {
    const files = [];
    for (const file of result.files) {
      exec.signal.throwIfAborted();
      const bytes = await fs.readFile(file.path, {signal: exec.signal});
      let image;
      try { image = await ctx.attachments.saveImage({data: bytes, mediaType: file.mediaType, name: path.basename(file.path)}); }
      catch { throw new ImageApiError('The PNG was saved, but attaching it to the chat failed. Recover the saved response without regenerating.', 'IMAGE_ATTACHMENT_FAILED', undefined, {recoveryId:result.requestId, outcomeUnknown:false}); }
      const stored = {path: file.path, bytes: file.bytes, image};
      if (typeof file.revised_prompt === 'string') stored.revised_prompt = file.revised_prompt;
      files.push(stored);
      if (exec.agent) latestImage.set(exec.agent.session,image);
    }
    return {model:result.model,files};
  }
  async function runImage(args, exec, operation) {
    let result;
    try { result = await operation(); return await storeResult(result, exec); }
    catch (error) {
      if (result && !(error instanceof ImageApiError)) error = new ImageApiError('The image was saved, but making its chat attachment failed. Recover the existing response without regenerating.', 'IMAGE_ATTACHMENT_FAILED', undefined, {recoveryId:result.requestId, outcomeUnknown:false});
      if (exec.signal.aborted || !(error instanceof ImageApiError)) throw error;
      return {model:args.model ?? 'auto', files:[], status:'failed', error:{
        code:error.code, message:error.message, retryable:!!error.retryable, outcome_unknown:!!error.outcomeUnknown,
        ...(error.recoveryId ? {recovery_id:error.recoveryId} : {}),
        ...(error.alternatives?.length ? {alternatives:error.alternatives} : {})
      }};
    }
  }
  const schema = required => ({type:'object',additionalProperties:false,required,properties});
  ctx.tools.register({
    name: 'generate_image',
    description: 'Create images from a text prompt with the GhostMetal Image API. Saves persistent PNG files and returns Markdown to display them in the final reply.',
    parameters: schema(['prompt']), output: imageOutput, timeoutMs: DEFAULT_TIMEOUT_MS + 60000,
    async execute(args,exec) {
      const directory = await outputDirectory(exec);
      return runImage(args,exec,() => generateImages(args,{outputDir:directory,signal:exec.signal,sessionId:exec.agent?.session.id}));
    }
  });
  ctx.tools.register({
    name: 'edit_image',
    description: 'Edit an existing or newly attached image using a prompt. Provide image_path, or omit it for the most recent attached/generated image in this chat. Saves a new PNG without overwriting the source.',
    parameters: {type:'object',additionalProperties:false,required:['prompt'],properties:{...properties,image_path:{type:'string',description:'Source image path. Relative paths use this chat workspace. Omit for the last image attached or generated in this chat.'}}},
    output: imageOutput, timeoutMs:DEFAULT_TIMEOUT_MS + 60000,
    async execute(args,exec) {
      const input = {...args};
      delete input.image_path;
      if (args.image_path !== undefined) {
        if (typeof args.image_path !== 'string' || !args.image_path.trim()) throw new Error('image_path must be a nonempty path.');
        const target = await ctx.fs.resolve(args.image_path,{cwd:exec.agent?.session.header.cwd,signal:exec.signal});
        const info = await ctx.fs.stat(target,exec.signal);
        if (!info || info.type !== 'file') throw new Error('Source image must be an existing regular file.');
        input.imageBytes = await ctx.fs.readBytes(target,exec.signal,32*1024*1024);
        input.filename = path.basename(target.displayPath);
      } else {
        await historyReady;
        const session=exec.agent?.session;
        const ref=session&&(latestImage.get(session)??(imageHistory?imageHistory.stateOf(session).latest:imageFromDerivedMessages(session)));
        if (!ref) throw new Error('Attach an image first or provide image_path.');
        const stored = await ctx.attachments.readImage(ref,exec.signal);
        input.imageBytes = stored.data;
        input.mediaType = stored.ref.mediaType;
        input.filename = stored.ref.name ?? 'source.png';
      }
      const directory = await outputDirectory(exec);
      return runImage(input,exec,() => editImages(input,{outputDir:directory,signal:exec.signal,sessionId:exec.agent?.session.id}));
    }
  });
  ctx.tools.register({
    name:'recover_image', description:'Recover a completed image response saved in this workspace after an interrupted download, file save, or chat attachment. No new image is generated or charged. Use the request_id returned as error.recovery_id.',
    parameters:{type:'object',additionalProperties:false,required:['request_id'],properties:{request_id:{type:'string'}}},
    output:imageOutput, timeoutMs:DEFAULT_TIMEOUT_MS + 60000,
    async execute(args,exec) {
      const directory = await outputDirectory(exec);
      return runImage({},exec,() => recoverImages(args.request_id,{outputDir:directory,signal:exec.signal}));
    }
  });
  ctx.tools.register({
    name:'image_quote',description:'Get the current GhostMetal Image API cost estimate before creating images. Does not generate or charge for images.',
    parameters:schema([]),output:textOutput,timeoutMs:45000,
    async execute(args,exec) { return {text:JSON.stringify(await quoteImages(args,{signal:exec.signal,timeoutMs:30000,sessionId:exec.agent?.session.id}))}; }
  });
  ctx.tools.register({
    name:'image_models',description:'List current GhostMetal image models, supported sizes and availability. Image models use the separate images API.',
    parameters:{type:'object',additionalProperties:false,properties:{}},output:textOutput,timeoutMs:45000,
    async execute(_args,exec) { return {text:JSON.stringify(await listImageModels({signal:exec.signal,timeoutMs:30000}))}; }
  });
  // Keep the headless tools usable without a web gateway or UI dependencies.
  optional(['typert'],function installImageSettings(settingsCtx){
    return import('./settings-service.js').then(({registerImageSettings})=>{registerImageSettings(settingsCtx,preferences,listImageModels);});
  });
  return Promise.all(startup).then(()=>{});
}
