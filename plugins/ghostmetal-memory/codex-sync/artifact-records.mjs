/** Record local research/teaching deliverable locations, never file contents. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {TARGET_PROJECT, redactSecrets} from './classifier.mjs';
import {normalizeProject} from '../store.mjs';

const EXTENSIONS = new Set(['.docx', '.pptx', '.xlsx', '.pdf']);
const PRIVATE = /пациент|patient|истори[яи]\s*болезни|медкарт|СНИЛС|паспорт|passport|birth|дата\s*рождения|credential|password|парол|секрет|secret|токен|token|api[_ -]?key|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 128000;
const MAX_RECORDS = 24;

function textOf(message) {
  if (typeof message?.text === 'string') return message.text;
  if (typeof message?.content === 'string') return message.content;
  return (Array.isArray(message?.content) ? message.content : [])
    .filter(item => item?.type === 'text' || item?.type === 'output_text')
    .map(item => item.text ?? '').join('\n');
}

function canonical(value) {
  const absolute = path.resolve(value);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function inside(root, file) {
  const relative = path.relative(canonical(root), canonical(file));
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isSameProject(value) {
  if(!value || !TARGET_PROJECT)return false;
  try{return normalizeProject(value)===normalizeProject(TARGET_PROJECT);}catch{return false;}
}

/** Extract bounded syntactic candidates only. All candidates need stat/realpath
 * validation; this function does not assume that mentioned files exist.
 */
export function localFileCandidates(text) {
  const value = String(text ?? '').slice(0, MAX_MESSAGE_CHARS);
  // Do not accept UNC/network paths. A local drive path or native POSIX path is
  // required. Extensions terminate the match, preserving spaces/parentheses.
  const pattern = /(?<![\p{L}\p{N}_])[A-Za-z]:[\\/][^\r\n<>"'|?*]+?\.(?:docx|pptx|xlsx|pdf)\b|\/(?!\/)[^\r\n<>"'|?*]+?\.(?:docx|pptx|xlsx|pdf)\b/giu;
  const candidates = [];
  for (const match of value.matchAll(pattern)) {
    if (candidates.length >= MAX_RECORDS * 2) break;
    const raw = match[0];
    const index = match.index;
    const prefix = value.slice(Math.max(0, index - 160), index);
    const tokenPrefix = prefix.match(/[^\s<>"'`]*$/u)?.[0] ?? '';
    // Reject URL schemes even when the matched substring starts after a host,
    // and reject a path matched from inside an UNC share.
    if (/[a-z][a-z0-9+.-]*:\/\//iu.test(tokenPrefix) || /^[a-z]:\/\//iu.test(raw) || /(?:^|[\s(])\\\\[^\s]*$/u.test(prefix)
      || (raw.startsWith('/') && /[:/\\]$/u.test(prefix))) continue;
    const lineStart = value.lastIndexOf('\n', index) + 1;
    const lineEnd = value.indexOf('\n', index + raw.length);
    const line = value.slice(lineStart, lineEnd < 0 ? value.length : lineEnd);
    if (PRIVATE.test(raw) || PRIVATE.test(line) || redactSecrets(raw) !== raw) continue;
    let decoded;
    try { decoded = decodeURIComponent(raw); } catch { continue; }
    if (!path.isAbsolute(decoded) || /^[\\/]{2}/u.test(decoded) || !EXTENSIONS.has(path.extname(decoded).toLowerCase())) continue;
    if (PRIVATE.test(decoded) || redactSecrets(decoded) !== decoded || decoded.length > 1500) continue;
    candidates.push({raw, path: decoded, index});
  }
  return candidates;
}

/**
 * allowedScientificTurn must come from the actual human request's topic gate,
 * never from the assistant's prose. Only assistant final messages are read.
 * allowedRoots are explicit local directories; symlink/junction escapes are
 * checked against real paths. This function only stats paths, never reads files.
 */
export async function extractArtifactRecords({assistantMessages = [], allowedScientificTurn = false, allowedRoots = [], project = TARGET_PROJECT, source = {}} = {}) {
  if (!isSameProject(project)) throw new TypeError('Artifact destination must match the explicitly authorized GM_CODEX_SYNC_PROJECT.');
  if (!allowedScientificTurn) return {records: [], rejected: 0};
  const roots = [];
  for (const root of allowedRoots) {
    if (typeof root !== 'string' || !path.isAbsolute(root) || /^[\\/]{2}/u.test(root)) continue;
    try {
      const real = await fs.realpath(root);
      if ((await fs.stat(real)).isDirectory()) roots.push(real);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    }
  }
  if (!roots.length) return {records: [], rejected: 0};
  const seen = new Set();
  const records = [];
  let rejected = 0;
  for (const message of assistantMessages.slice(0, MAX_MESSAGES)) {
    if (message?.role !== 'assistant' || (message.phase !== 'final' && message.channel !== 'final')) continue;
    for (const candidate of localFileCandidates(textOf(message))) {
      if (records.length >= MAX_RECORDS) break;
      let real;
      try {
        real = await fs.realpath(candidate.path);
        if (!(await fs.stat(real)).isFile() || !EXTENSIONS.has(path.extname(real).toLowerCase()) || !roots.some(root => inside(root, real))) {
          rejected++; continue;
        }
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EINVAL'].includes(error.code)) throw error;
        rejected++; continue;
      }
      if (PRIVATE.test(real) || redactSecrets(real) !== real) { rejected++; continue; }
      const identity = canonical(real);
      if (seen.has(identity)) continue;
      seen.add(identity);
      const digest = createHash('sha256').update(identity).digest('hex').slice(0, 24);
      const fileName = path.basename(real);
      const memoryText = `В итоговом ответе Codex по научной работе или преподаванию упомянут файл «${fileName}»: ${real}. Наличие на диске проверено при синхронизации; содержимое не проверено. Это историческая ссылка на результат работы, не утверждение о его научной достоверности.`;
      if (memoryText.length > 1500) { rejected++; continue; }
      records.push({
        key: `artifact.codex.${digest}`, category: 'project', scope: 'project', project: TARGET_PROJECT,
        text: memoryText,
        keywords: ['Алена работа', 'документы', 'файлы', 'результат', path.extname(real).slice(1), fileName.slice(0, 80)],
        confidence: 1,
        source: {
          sessionId: String(message.sessionId ?? message.threadId ?? source.sessionId ?? ''),
          eventId: String(message.eventId ?? message.id ?? source.eventId ?? ''),
          quote: candidate.raw,
        },
      });
    }
  }
  return {records, rejected};
}
