import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Context} from '@deepseek-ai/cordis';
import {
  DEFAULTS_URL,
  RemoteDefaults,
  normalizeRemoteDefaults,
  readRemoteDefaults,
} from './remote-defaults.mjs';
import {normalizeCatalog, CATALOG_URL} from './catalog.mjs';
import * as catalogPlugin from './index.mjs';
import {routeImage} from '../ghostmetal-images/router.js';

const sampleDefaults = {
  schema: 1,
  updated_at: '2026-12-21T19:17:36Z',
  aliases: {
    'glm-5.3-long': 'glm-5.3',
    'qwen-3.8-next': 'qwen-4.0',
    'ds-4.1-1214': 'deepseek-4.1-1214',
  },
  roles: {
    chat: {model: 'deepseek-4.1-1214', reasoning: 'medium'},
    subagent: {model: 'deepseek-4.1-1214', reasoning: 'medium'},
    memory: {model: 'qwen-4.0', reasoning: 'off'},
    nextPrompt: {model: 'deepseek-4.1-1214', reasoning: 'off'},
    image: {model: 'flux-3-image-klein'},
  },
};

const sampleModels = {
  data: [
    {id: 'deepseek-4.1-1214', site_sort: 10, site_badge: 'flagship', architecture: {input_modalities: ['text', 'image'], output_modalities: ['text']}, context_length: 1048576, top_provider: {max_completion_tokens: 131072}, supported_parameters: ['tools', 'reasoning_effort'], reasoning: {supported_efforts: ['none', 'low', 'medium', 'high'], default_effort: 'medium'}, availability: {state: 'available'}},
    {id: 'glm-5.3', site_sort: 15, site_badge: 'flagship', architecture: {input_modalities: ['text', 'image'], output_modalities: ['text']}, context_length: 1048576, top_provider: {max_completion_tokens: 131072}, supported_parameters: ['tools', 'reasoning_effort'], reasoning: {supported_efforts: ['none', 'low', 'medium', 'high'], default_effort: 'medium'}, availability: {state: 'available'}},
    {id: 'qwen-4.0', site_sort: 20, site_badge: 'fast', architecture: {input_modalities: ['text', 'image'], output_modalities: ['text']}, context_length: 1048576, top_provider: {max_completion_tokens: 65536}, supported_parameters: ['tools', 'reasoning_effort'], reasoning: {supported_efforts: ['none', 'low', 'medium', 'high'], default_effort: 'medium'}, availability: {state: 'available'}},
    {id: 'qwen-image-2.1', kind: 'image_generation', architecture: {input_modalities: ['text'], output_modalities: ['image']}, capabilities: {image_generation: true, image_editing: true}, image_formats: [{size: '1024x1024'}], availability: {state: 'available'}},
    {id: 'flux-3-image-klein', kind: 'image_generation', architecture: {input_modalities: ['text'], output_modalities: ['image']}, capabilities: {image_generation: true, image_editing: true}, image_formats: [{size: '1024x1024'}], availability: {state: 'available'}},
  ],
};

test('RemoteDefaults validates schema, caches atomically, rejects tampered cache, and handles 404/signed-out cleanly', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-remote-defaults-'));
  t.after(() => fs.rm(tmp, {recursive: true, force: true}));
  const filename = path.join(tmp, 'gmh-defaults.json');

  assert.throws(() => normalizeRemoteDefaults({schema: 2}), /DEFAULTS_INVALID_RESPONSE/);
  const norm = normalizeRemoteDefaults(sampleDefaults);
  assert.equal(norm.roles.chat.model, 'deepseek-4.1-1214');
  assert.equal(norm.roles.memory.reasoning, 'off');
  assert.equal(norm.aliases['glm-5.3-long'], 'glm-5.3');

  // Signed-out must NOT send a network request
  let hits = 0;
  const signedOut = new RemoteDefaults({
    filename,
    getKey: async () => undefined,
    fetchImpl: async () => { hits++; return Response.json(sampleDefaults); },
  });
  await signedOut.refresh();
  assert.equal(hits, 0);
  assert.equal(signedOut.status().error, 'DEFAULTS_AUTH_REQUIRED');
  await signedOut.close();

  // Signed-in fetches with Bearer token and caches atomically
  const signedIn = new RemoteDefaults({
    filename,
    getKey: async () => 'gm1_test_key_AAAAAAAAAAA',
    fetchImpl: async (url, init) => {
      assert.equal(url, DEFAULTS_URL);
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer gm1_test_key_AAAAAAAAAAA');
      return Response.json(sampleDefaults);
    },
  });
  await signedIn.refresh();
  assert.equal(signedIn.status().ready, true);
  assert.equal(signedIn.status().roles.image.model, 'flux-3-image-klein');
  await signedIn.close();

  // Reopen offline from cache
  const offline = await readRemoteDefaults(filename);
  assert.equal(offline.roles.chat.model, 'deepseek-4.1-1214');

  // Tampered cache fails closed
  const tampered = JSON.parse(await fs.readFile(filename, 'utf8'));
  tampered.roles.chat.model = 'evil-model';
  await fs.writeFile(filename, JSON.stringify(tampered));
  await assert.rejects(readRemoteDefaults(filename), /DEFAULTS_CACHE_INVALID/);
});

test('CatalogController applies /v1/gmh/defaults to roles, aliases, subagents, and Auto image routing', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-catalog-remote-'));
  t.after(() => fs.rm(tmp, {recursive: true, force: true}));

  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  ctx.provide('credentials', {async resolve() { return {value: 'gm1_test_key_AAAAAAAAAAA'}; }});
  const config = {providers: {ghostmetal: {baseURL: 'https://api.ghostmetal.io/v1', api: 'openai-completions', reasoning: 'low', models: []}}};
  let defaultSel = {provider: 'ghostmetal', model: 'glm-5.3-long'};
  let revision = 1;
  ctx.provide('llm', {});
  ctx.provide('agentDefaultModel', {
    currentSelection: () => defaultSel,
    saveSelection: async next => { defaultSel = next; },
  });
  ctx.provide('settings', {
    writable: true,
    describe: () => [{ns: 'llm-pi-ai', value: config, revision}],
    mutate: async (_ns, ops) => {
      for (const op of ops) {
        if (op.path.at(-1) === 'models') config.providers.ghostmetal.models = op.value;
        if (op.path.at(-1) === 'reasoning') config.providers.ghostmetal.reasoning = op.value;
      }
      revision++;
    },
  });

  await ctx.plugin(catalogPlugin, {startup: false, stateDir: tmp});
  const controller = ctx.get('gmCatalog');
  await controller.ready();
  controller.catalog.snapshot = {schema: 1, source: CATALOG_URL, fetchedAt: Date.now(), digest: 'c1', models: normalizeCatalog(sampleModels)};
  controller.remoteDefaults.snapshot = {schema: 1, source: DEFAULTS_URL, fetchedAt: Date.now(), ...normalizeRemoteDefaults(sampleDefaults)};
  await controller.sync();

  // Retired glm-5.3-long migrates to server default chat model + reasoning
  assert.deepEqual(defaultSel, {provider: 'ghostmetal', model: 'deepseek-4.1-1214', reasoningEffort: 'medium'});
  assert.equal(config.providers.ghostmetal.reasoning, 'medium');

  // Role resolution honors server defaults for memory, nextPrompt, subagent, compaction
  assert.equal(controller.resolveRole('memory').model, 'qwen-4.0');
  assert.equal(controller.resolveRole('memory').reasoningEffort, 'off');
  assert.equal(controller.resolveRole('compaction', {parentSelection: {provider: 'ghostmetal', model: 'glm-5.3'}}).model, 'glm-5.3');
  assert.equal(controller.resolveRole('compaction', {parentSelection: {provider: 'ghostmetal', model: 'glm-5.3'}}).reasoningEffort, 'off');
  assert.equal(controller.resolveRole('nextPrompt').model, 'deepseek-4.1-1214');
  assert.equal(controller.resolveRole('nextPrompt').reasoningEffort, 'off');
  assert.equal(controller.resolveRole('subagent').model, 'deepseek-4.1-1214');
  assert.equal(controller.resolveRole('subagent').reasoningEffort, 'medium');

  // Subagent startup picks up server default subagent model & reasoning automatically
  let subSel = null;
  await ctx.serial('agent/created', {
    agent: {session: {header: {origin: 'subagent'}}, model: {current: () => ({provider: 'ghostmetal', model: 'glm-5.3'}), select: s => { subSel = s; }}},
    source: 'startup',
  });
  assert.deepEqual(subSel, {provider: 'ghostmetal', model: 'deepseek-4.1-1214', reasoningEffort: 'medium'});

  // Aliases enrich model catalog status and allow alias availability check
  const st = controller.status();
  assert.deepEqual(st.models.find(m => m.id === 'glm-5.3').aliases, ['glm-5.3-long']);
  assert.equal(controller.available('glm-5.3-long'), true);

  // Image catalog marks server default image model and routeImage Auto selects it
  const imgs = await controller.images();
  assert.equal(imgs.find(m => m.id === 'flux-3-image-klein').is_default_image, true);
  assert.equal(routeImage({prompt: 'A mountain landscape'}, imgs).args.model, 'flux-3-image-klein');
  // Manual image-model selection remains authoritative
  assert.equal(routeImage({prompt: 'A mountain landscape'}, imgs, {preference: 'qwen-image-2.1'}).args.model, 'qwen-image-2.1');
});
