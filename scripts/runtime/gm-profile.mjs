import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { verifyCandidate, isolatedPath, createProfile, composeProfile } from './profile.mjs';
import { sha256 } from './overlay.mjs';
import { prepareDesktopProfile } from './distribution.mjs';

import {GM_PLUGINS, PUBLIC_COMPACTION, PRUNER} from './gm-defaults.mjs';
export {GM_PLUGINS, GM_PROVIDER, BASELINE_COMPACTION, PUBLIC_COMPACTION, adaptPreset, gmEntries} from './gm-defaults.mjs';

export async function prepareGmProfile({ installRoot, home, workspace, port = 3080, extraEntries = [] }) {
  const candidate = await verifyCandidate(installRoot); installRoot = candidate.directory;
  home = await isolatedPath(home); workspace = await isolatedPath(workspace);
  if (!candidate.receipt.pluginsIncluded) throw new Error('STAGED_GM_PLUGINS_REQUIRED');
  await fs.mkdir(workspace, { recursive: true });
  for (const [id, name] of Object.entries(GM_PLUGINS)) await fs.access(path.join(installRoot, 'plugins', id, name));
  // Exercise the real Desktop distribution path. The smoke profile must not
  // manufacture Team availability or a second copy of the GM defaults.
  await createProfile({ home, profile: 'web', bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] });
  await prepareDesktopProfile({ runtimeRoot: installRoot, home, profileDir: path.join(home, 'profiles/web'), workspace, port });
  await fs.writeFile(path.join(home, 'profiles/web/cordis.patch.yml'), JSON.stringify(extraEntries, null, 2));
  const composed = await composeProfile({ installRoot, home, profile: 'web', output: path.join(home, 'composed-config.json') });
  const require = createRequire(path.join(installRoot, 'package.json'));
  const gaps = [];
  for (const [name, relative] of [['curated-skills', 'skills/team-ledger/SKILL.md'], ['personas', 'agents'], ['quality-preflight', 'tools/quality-runtime/preflight.py'], ['portable-hook-config', 'hooks/config.json']]) {
    try { await fs.access(path.join(installRoot, relative)); } catch { gaps.push({ component: name, state: 'not_packaged' }); }
  }
  for (const name of ['@huggingface/transformers', 'pptxgenjs']) { try { require.resolve(name); } catch { gaps.push({ component: name, state: 'dependency_missing' }); } }
  gaps.push({ component: 'python-office-renderers', state: 'not_native_qualified' }, { component: 'terraphim-binary', state: 'not_native_qualified' },
    { component: 'live-provider-catalog-and-login', state: 'not_tested' });
  const receipt = { schema: 1, status: 'GM_FULL_PROFILE_COMPOSED_WITH_GAPS', scope: 'full-gm-candidate-not-diagnostic-baseline',
    candidateReceiptSha256: candidate.receiptSha256, composedSha256: composed.sha256, plugins: Object.keys(GM_PLUGINS),
    disabled: [{ id: 'ghostmetal-semantic-process', reason: 'Workbench already uses its process engine; duplicate eager loader is redundant and its model dependency is not packaged.' }],
    compaction: { policy: PUBLIC_COMPACTION, pruner: {enabled:false,legacySettings:PRUNER}, mode: 'public-defaults-with-existing-glm-long-pressure-and-retention-preserved', imageOffload: false, historicalImageReplay: true, invoked: false },
    missing: gaps, profilePath: path.relative(installRoot, home), nativeBootTested: false, fullHarnessQualified: false, releaseQualified: false };
  await fs.writeFile(path.join(home, 'gm-profile-receipt.json'), JSON.stringify(receipt, null, 2));
  return { ...receipt, home, sha256: sha256(Buffer.from(JSON.stringify(receipt, null, 2))) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { 'install-root': { type: 'string' }, home: { type: 'string' }, workspace: { type: 'string' } } });
    if (!values['install-root'] || !values.home || !values.workspace) throw new Error('Required: --install-root --home --workspace (isolated .build paths only)');
    console.log(JSON.stringify(await prepareGmProfile({ installRoot: values['install-root'], home: values.home, workspace: values.workspace }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
