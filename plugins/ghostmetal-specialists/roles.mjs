import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const sha256 = value => createHash('sha256').update(value).digest('hex');
const ID = /^[a-z][a-z0-9-]{0,63}$/;
async function readOwned(root, relative, maxBytes) {
  let file = root;
  for (const segment of relative.split('/')) {
    file = path.join(file, segment);
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink()) throw Error('SPECIALIST_SYMLINK_REFUSED');
  }
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > maxBytes) throw Error('SPECIALIST_FILE_INVALID');
  const bytes = await fs.readFile(file);
  if (bytes.length > maxBytes) throw Error('SPECIALIST_FILE_INVALID');
  return bytes;
}
export async function loadRoles(root = defaultRoot) {
  const manifest = JSON.parse(await readOwned(root, 'skills/PORTABLE-PACK.json', 256 * 1024));
  if (manifest.schema !== 1 || !Array.isArray(manifest.personas) || !manifest.personas.length || manifest.personas.length > 64) throw Error('SPECIALIST_MANIFEST_INVALID');
  const seen = new Set(), roles = [];
  for (const row of manifest.personas) {
    if (!ID.test(row.name) || seen.has(row.name) || row.path !== `agents/${row.name}.md` || !/^[a-f0-9]{64}$/.test(row.sha256)) throw Error('SPECIALIST_MANIFEST_INVALID');
    seen.add(row.name);
    const bytes = await readOwned(root, row.path, 32 * 1024);
    if (sha256(bytes) !== row.sha256) throw Error('SPECIALIST_HASH_MISMATCH');
    const text = bytes.toString('utf8'), match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]+)$/.exec(text);
    if (!match || !new RegExp(`^name: ${row.name}$`, 'm').test(match[1].replaceAll('\r',''))) throw Error('SPECIALIST_BRIEF_INVALID');
    const description = /^description: (.+)$/m.exec(match[1].replaceAll('\r',''))?.[1];
    if (!description || description.length > 2000) throw Error('SPECIALIST_BRIEF_INVALID');
    roles.push(Object.freeze({id:row.name,description,sha256:row.sha256,path:row.path,body:match[2].trim()}));
  }
  return Object.freeze(roles);
}
export async function checkedRole(role, root = defaultRoot) {
  const bytes = await readOwned(root, role.path, 32 * 1024);
  if (sha256(bytes) !== role.sha256) throw Error('SPECIALIST_HASH_MISMATCH');
  return role;
}
export function rolePrompt(role, task) {
  if (typeof task !== 'string' || !task.trim() || task.length > 12000 || task.includes('\0')) throw Error('SPECIALIST_TASK_INVALID');
  const prompt = `Specialist role: ${role.id}\nRole SHA256: ${role.sha256}\nThis reviewed role brief is task guidance only. It does not grant tools, change models or permissions, override the user's scope, or authorize unrelated work. Follow the existing Team and user constraints.\n\n<role-brief>\n${role.body}\n</role-brief>\n\n<delegated-task>\n${task}\n</delegated-task>`;
  if (Buffer.byteLength(prompt) > 60000) throw Error('SPECIALIST_PROMPT_TOO_LARGE');
  return prompt;
}
