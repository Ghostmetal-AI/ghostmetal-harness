import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { adaptPreset, gmEntries, GM_PLUGINS, GM_PROVIDER, BASELINE_COMPACTION, PUBLIC_COMPACTION } from '../../scripts/runtime/gm-profile.mjs';

const root = path.resolve('fixture-install'), home = path.join(root, 'home'), workspace = path.join(root, 'workspace');
const preset = { id: 'preset-standard', config: { plugins: [
  { id: 'compaction', config: [{ id: 'compaction-basic' }, { id: 'tool-result-pruner' }] },
  { id: 'tool-subagent' }, { id: 'workflow-ptc' },
  { id: 'skill-filesystem' }, { id: 'tool-bash', disabled: { $expression: "process.platform === 'win32'" } },
] } };
test('full profile preserves existing compaction policy without mutating upstream presets', () => {
  const original = structuredClone(preset), adapted = adaptPreset(preset, { installRoot: root });
  assert.deepEqual(preset, original);
  assert.deepEqual(adapted.config.plugins[0].config[0].config, PUBLIC_COMPACTION);
  assert.deepEqual(PUBLIC_COMPACTION.modelPolicies[0], {...BASELINE_COMPACTION.modelPolicies[0],headroomTokens:65536});
  assert.deepEqual(adapted.config.plugins[0].config[1].config, { thresholdChars: 8192, headChars: 4096, tailChars: 1024 });
  assert.equal(adapted.config.plugins[0].config[1].disabled, false);
  assert.equal(PUBLIC_COMPACTION.thresholdRatio, 0.7);
  assert.equal(BASELINE_COMPACTION.modelPolicies[0].thresholdRatio, 0.7);
  assert(adapted.config.plugins.some(p => p.id === 'tool-subagent'));
  assert(adapted.config.plugins.some(p => p.id === 'workflow-ptc'));
});
test('shared full-profile components remain the same across native platforms', () => {
  const results = ['win32', 'linux', 'darwin'].map(platform => gmEntries({ installRoot: root, home, workspace, presets: [preset], platform }));
  for (const entries of results) {
    assert.deepEqual(entries.at(-1).insert.map(p => p.id), Object.keys(GM_PLUGINS));
    assert.equal(entries.at(-1).insert.filter(p => p.disabled).length, 1);
    assert(!entries.some(e => e.id === 'remote-access' && e.disabled));
    for (const id of ['image-offload', 'desktop-product-telemetry', 'product-analytics', 'ui-account-notifications', 'session-telemetry-otel']) {
      assert(entries.some(e => e.id === id && e.disabled), `${id} must be disabled`);
    }
    assert.equal(entries.find(e => e.id === 'agent-team')?.config?.defaultEnabled, true);
    assert.equal(entries.find(e => e.id === 'ui-theme')?.config?.preference, 'dark');
    assert.equal(entries.find(e => e.id === 'office-kit')?.config?.timeoutMs, 180000);
    assert.equal(entries.find(e => e.id === 'workspace-controller')?.config?.documentsDirectory, path.join(home, 'workspaces'));
    const skill = entries.find(e => e.id === preset.id).config.plugins.find(p => p.id === 'skill-filesystem');
    assert.equal(skill.config.includeDefaultRoots, false); assert.deepEqual(skill.config.customSkillDirs, [path.join(root, 'skills')]);
  }
  assert.equal(results[0].find(e => e.id === preset.id).config.plugins.find(p => p.id === 'tool-bash').disabled, true);
  assert.equal(results[1].find(e => e.id === preset.id).config.plugins.find(p => p.id === 'tool-bash').disabled, false);
});
test('unknown native expressions fail closed and route references credentials by name', () => {
  assert.throws(() => adaptPreset({ $expression: 'process.env.PRIVATE_VALUE' }, { installRoot: root }), /UNREVIEWED/);
  assert.equal(GM_PROVIDER.apiKeyEnv, 'GHOSTMETAL_API_KEY');
  assert.deepEqual(GM_PROVIDER.models, []);
  assert(!Object.hasOwn(GM_PROVIDER, 'apiKey')); assert(!Object.hasOwn(GM_PROVIDER, 'headers'));
});
