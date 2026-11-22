import fs from 'node:fs/promises';
import path from 'node:path';
import { sha256, relativePath } from './overlay.mjs';
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export async function verifyCuratedPack(root) {
  const file = path.join(root, 'skills/PORTABLE-PACK.json');
  let bytes;
  try { bytes = await fs.readFile(file); } catch (error) { if (error.code === 'ENOENT') return { present: false }; throw error; }
  const pack = JSON.parse(bytes), checked = [];
  if (pack.schema !== 1 || !Array.isArray(pack.skills) || !Array.isArray(pack.personas)) throw new Error('INVALID_CURATED_PACK');
  async function check(relative, expected) {
    if (!digest(expected)) throw new Error('INVALID_CURATED_DIGEST');
    if (sha256(await fs.readFile(relativePath(root, relative))) !== expected) throw new Error('CURATED_OUTPUT_MISMATCH: ' + relative);
    checked.push(relative);
  }
  for (const skill of pack.skills) {
    if (!/^skills\/[a-z0-9-]+$/.test(skill.path)) throw new Error('INVALID_CURATED_SKILL_PATH');
    await check(skill.path + '/SKILL.md', skill.skillSha256);
    if (skill.provenance) {
      const provenance = JSON.parse(await fs.readFile(relativePath(root, skill.path + '/' + skill.provenance)));
      if (provenance.schema !== 1) throw new Error('INVALID_SKILL_PROVENANCE');
      if (provenance.upstream && !/^[a-f0-9]{40}$/.test(provenance.upstream.commit)) throw new Error('UNPINNED_SKILL_PROVENANCE');
      for (const source of provenance.files ?? []) { if (!digest(source.sourceSha256)) throw new Error('INVALID_IMPORTED_SOURCE_DIGEST'); await check(skill.path + '/' + source.path, source.sha256); }
      if (provenance.licenseSha256) await check(skill.path + '/LICENSE', provenance.licenseSha256);
      if (provenance.source) await check(provenance.source, provenance.sourceSha256);
    }
  }
  for (const persona of pack.personas) {
    if (!/^agents\/[a-z0-9-]+\.md$/.test(persona.path) || !/^[a-f0-9]{40}$/.test(persona.upstream?.commit)
      || !digest(persona.importedSourceSha256) || !digest(persona.upstream?.originalSha256)) throw new Error('INVALID_PERSONA_PROVENANCE');
    await check(persona.path, persona.sha256);
  }
  const license = await fs.readFile(path.join(root, 'agents/LICENSE.upstream'));
  if (!license.length) throw new Error('EMPTY_PERSONA_LICENSE');
  return { present: true, manifestSha256: sha256(bytes), checkedOutputs: checked.length, personaLicenseSha256: sha256(license),
    publicDistributionQualified: false, note: 'Checks shipped outputs and pinned provenance records; does not independently re-download upstream sources or grant public licenses.' };
}
