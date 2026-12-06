import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateArtifacts } from './contract.mjs';
import { externalResourcePath } from './resources.mjs';
import { sanitizedChildEnv } from '../ghostmetal-assurance/security.mjs';

const HELPER = fileURLToPath(new URL('./office_text.py', import.meta.url));
const MAX_INPUT = 64 * 1024 * 1024;
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
class TextError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function readCheckedBytes(workspace, relative, expectedHash) {
  const root = path.resolve(workspace);
  const parts = relative.split(/[\\/]/);
  let cursor = root;
  for (let index = -1; index < parts.length; index++) {
    if (index >= 0) cursor = path.join(cursor, parts[index]);
    const stat = await fs.lstat(cursor);
    if (stat.isSymbolicLink()) throw new TextError('TEXT_UNSAFE_PATH', 'Artifact text path contains a symbolic link or junction.');
    if (index < parts.length - 1 && !stat.isDirectory()) throw new TextError('TEXT_UNSAFE_PATH', 'Artifact text parent is not a directory.');
  }
  const actualRoot = await fs.realpath(root), actualFile = await fs.realpath(cursor);
  const within = path.relative(actualRoot, actualFile);
  if (!within || within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) throw new TextError('TEXT_UNSAFE_PATH', 'Artifact text path escapes the workspace.');
  const handle = await fs.open(cursor, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(MAX_INPUT)) throw new TextError('TEXT_INPUT_LIMIT', 'Text extraction requires a regular file of at most 64 MiB.');
    const bytes = await handle.readFile();
    if (bytes.length > MAX_INPUT) throw new TextError('TEXT_INPUT_LIMIT', 'Artifact grew beyond the text extraction size limit.');
    const after = await handle.stat({ bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || digest(bytes) !== expectedHash)
      throw new TextError('TEXT_HASH_CHANGED', 'Artifact bytes changed after the public contract check.');
    return bytes;
  } finally { await handle.close(); }
}

async function extractOffice(bytes, extension, runtime) {
  if (typeof runtime?.python !== 'string' || !path.isAbsolute(runtime.python)) throw new TextError('TEXT_RUNTIME_UNAVAILABLE', 'A configured absolute Python interpreter path is required for Office text checks.');
  const output = await new Promise((resolve, reject) => {
    const child = execFile(runtime.python, ['-I', '-S', '-B', externalResourcePath(HELPER), '--kind', extension], {
      windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8', env: sanitizedChildEnv({ PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' }),
    }, (error, stdout) => {
      if (error) reject(new TextError('TEXT_RUNTIME_ERROR', 'The fixed Office text helper did not finish successfully.'));
      else resolve(stdout);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
  let result;
  try { result = JSON.parse(output); } catch { throw new TextError('TEXT_RUNTIME_ERROR', 'The fixed Office text helper returned invalid JSON.'); }
  if (!result.ok) throw new TextError(result.code ?? 'TEXT_RUNTIME_ERROR', result.message ?? 'Office text extraction failed.');
  if (result.sha256 !== digest(bytes) || typeof result.text !== 'string') throw new TextError('TEXT_HASH_CHANGED', 'Office text is not bound to the checked artifact bytes.');
  return result.text;
}

/** Validate public structure and optional literal textIncludes; never repair files. */
export async function validatePublicArtifacts(workspace, contract, runtime = {}) {
  if (!plainObject(contract) || !Array.isArray(contract.outputs)) return validateArtifacts(workspace, contract);
  const stripped = { ...contract, outputs: contract.outputs.map(output => {
    if (!plainObject(output)) return output;
    const { textIncludes: _textIncludes, ...base } = output;
    return base;
  }) };
  const result = await validateArtifacts(workspace, stripped);
  const add = (passed, code, message, artifactPath) => result.checks.push({ passed, code, message, path: artifactPath });
  let checkedText = false;
  for (let index = 0; index < contract.outputs.length; index++) {
    const output = contract.outputs[index];
    if (!plainObject(output) || output.textIncludes === undefined) continue;
    const literals = output.textIncludes;
    if (!Array.isArray(literals) || literals.length > 128 || literals.some(value => typeof value !== 'string' || !value.trim() || value.length > 2048) || literals.reduce((total, value) => total + value.length, 0) > 32768) {
      add(false, 'INVALID_TEXT_CONTRACT', 'textIncludes must contain at most 128 nonempty public strings, each at most 2048 characters and 32768 characters total.', output.path ?? null);
      if (result.outputs[index]?.path === output.path) result.outputs[index].passed = false;
      continue;
    }
    if (!literals.length) continue;
    const report = result.outputs[index];
    if (!report?.sha256 || report.path !== output.path) { add(false, 'TEXT_UNAVAILABLE', 'A stable artifact is required before checking public literals.', output.path ?? null); continue; }
    checkedText = true;
    const start = result.checks.length;
    try {
      const bytes = await readCheckedBytes(workspace, output.path, report.sha256);
      const extension = path.extname(output.path).slice(1).toLowerCase();
      let text;
      if (extension === 'docx' || extension === 'pptx') text = await extractOffice(bytes, extension, runtime);
      else {
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { throw new TextError('TEXT_ENCODING', 'Ordinary text artifact must contain valid UTF-8.'); }
      }
      for (const literal of literals) add(text.includes(literal), 'TEXT_INCLUDES', `Artifact must include public literal ${JSON.stringify(literal)}.`, output.path);
    } catch (error) {
      add(false, error instanceof TextError ? error.code : 'TEXT_READ_ERROR', error instanceof TextError ? error.message : 'Artifact text could not be read safely.', output.path);
    }
    report.passed = report.passed && result.checks.slice(start).every(item => item.passed);
  }
  // Recheck structure and hashes after helper execution, tying text to the same
  // published byte snapshots even if a writer replaced a file in the meantime.
  if (checkedText) {
    const after = await validateArtifacts(workspace, stripped);
    for (const output of result.outputs) {
      if (!output.sha256) continue;
      const current = after.outputs.find(item => item.path === output.path);
      // A missing literal already marks output.passed false, whereas structural
      // validation after extraction can still pass. Compare hashes separately.
      if (!current?.sha256 || current.sha256 !== output.sha256) {
        add(false, 'TEXT_HASH_CHANGED', 'Artifact changed or failed its structural contract during text validation.', output.path);
        output.passed = false;
      }
    }
  }
  result.passed = result.checks.length > 0 && result.checks.every(item => item.passed);
  return result;
}
