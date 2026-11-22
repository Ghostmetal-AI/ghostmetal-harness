import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Public output-contract validation only. This module never discovers expected
// answers, reads fixtures/oracles, repairs artifacts, or approves a task's meaning.
// The caller must authenticate/load the contract separately. Path checks reject
// symbolic links/junctions at inspection time; they are not an OS security boundary.
const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'pattern']);
const MAX_JSON_BYTES = 32 * 1024 * 1024;

class ContractError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new ContractError(code, message); };
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const pointer = value => String(value).replaceAll('~', '~0').replaceAll('/', '~1');
const sameIdentity = (left, right) => left.dev === right.dev && left.ino === right.ino && left.mode === right.mode;
const sameFile = (left, right) => sameIdentity(left, right) && left.size === right.size &&
  left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;

function relativeParts(relative) {
  if (typeof relative !== 'string' || !relative || relative.length > 4096 ||
      /[\x00-\x1f]/.test(relative) || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.includes(':')) {
    fail('UNSAFE_PATH', 'Output path must be a nonempty relative path without control characters or drive/stream prefixes.');
  }
  const parts = relative.split(/[\\/]/);
  if (parts.some(part => !part || part === '.' || part === '..' || /[ .]$/.test(part) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    fail('UNSAFE_PATH', 'Output path contains traversal, an empty component, or a Windows device/ambiguous name.');
  }
  return parts;
}

function validateSchema(schema, at = '#', ancestors = new Set(), depth = 0) {
  if (depth > 64 || !plainObject(schema) || ancestors.has(schema)) fail('INVALID_CONTRACT', `Invalid or cyclic JSON schema at ${at}.`);
  const next = new Set(ancestors).add(schema);
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) fail('INVALID_CONTRACT', `Unsupported JSON schema keyword at ${at}/${pointer(key)}.`);
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.length || new Set(types).size !== types.length || types.some(type => !TYPES.has(type)))
      fail('INVALID_CONTRACT', `Unsupported JSON type at ${at}/type.`);
  }
  if (schema.properties !== undefined) {
    if (!plainObject(schema.properties)) fail('INVALID_CONTRACT', `properties must be an object at ${at}.`);
    for (const [name, child] of Object.entries(schema.properties)) validateSchema(child, `${at}/properties/${pointer(name)}`, next, depth + 1);
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== 'string') || new Set(schema.required).size !== schema.required.length))
    fail('INVALID_CONTRACT', `required must contain unique property names at ${at}.`);
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean')
    fail('INVALID_CONTRACT', `additionalProperties must be boolean at ${at}.`);
  if (schema.items !== undefined) validateSchema(schema.items, `${at}/items`, next, depth + 1);
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== 'string') fail('INVALID_CONTRACT', `pattern must be a string at ${at}.`);
    try { new RegExp(schema.pattern, 'u'); } catch { fail('INVALID_CONTRACT', `Invalid regular expression at ${at}/pattern.`); }
  }
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || !schema.enum.length) fail('INVALID_CONTRACT', `enum must be a nonempty JSON array at ${at}.`);
    for (const value of schema.enum) assertJsonValue(value, new Set(), depth + 1);
  }
}

function assertJsonValue(value, ancestors, depth) {
  if (depth > 64) fail('INVALID_CONTRACT', 'JSON enum nesting is too deep.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return;
  if ((!plainObject(value) && !Array.isArray(value)) || ancestors.has(value)) fail('INVALID_CONTRACT', 'enum contains a non-JSON value.');
  const next = new Set(ancestors).add(value);
  for (const child of Object.values(value)) assertJsonValue(child, next, depth + 1);
}

function jsonEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => jsonEqual(value, b[index]));
  if (plainObject(a) && plainObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]));
  }
  return false;
}

function matchesType(value, type) {
  if (type === 'null') return value === null;
  if (type === 'object') return plainObject(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}

function checkJson(value, schema, add, at = '', depth = 0) {
  if (depth > 128) { add(false, 'JSON_DEPTH', 'JSON nesting exceeds the validation limit.', at); return; }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matches = types.some(type => matchesType(value, type));
    add(matches, 'JSON_TYPE', `Expected JSON type: ${types.join(' or ')}.`, at);
    if (!matches) return;
  }
  if (schema.enum !== undefined) add(schema.enum.some(candidate => jsonEqual(value, candidate)), 'JSON_ENUM', 'Value must match a public enum member.', at);
  if (typeof value === 'string' && schema.pattern !== undefined)
    add(new RegExp(schema.pattern, 'u').test(value), 'JSON_PATTERN', 'String must match the public pattern.', at);
  if (plainObject(value)) {
    for (const key of schema.required ?? []) add(Object.hasOwn(value, key), 'JSON_REQUIRED', 'Required property must exist.', `${at}/${pointer(key)}`);
    const properties = schema.properties ?? {};
    if (schema.additionalProperties === false)
      for (const key of Object.keys(value)) if (!Object.hasOwn(properties, key))
        // An unknown property name is artifact content too. Keep it out of logs.
        add(false, 'JSON_EXTRA_PROPERTY', 'Additional property is not allowed.', at);
    for (const [key, child] of Object.entries(properties)) if (Object.hasOwn(value, key)) checkJson(value[key], child, add, `${at}/${pointer(key)}`, depth + 1);
  }
  if (Array.isArray(value) && schema.items !== undefined)
    value.forEach((item, index) => checkJson(item, schema.items, add, `${at}/${index}`, depth + 1));
}

async function inspectPath(workspace, parts) {
  const records = [];
  let cursor = workspace;
  for (let index = -1; index < parts.length; index++) {
    if (index >= 0) cursor = path.join(cursor, parts[index]);
    const stat = await fs.lstat(cursor, { bigint: true });
    if (stat.isSymbolicLink()) fail('REPARSE_PATH', 'Workspace/output path contains a symbolic link or junction.');
    const isLast = index === parts.length - 1;
    if (isLast ? !stat.isFile() : !stat.isDirectory()) fail('NOT_REGULAR_FILE', isLast ? 'Output must be a regular file.' : 'Output parent must be a directory.');
    records.push({ path: cursor, stat });
  }
  const realWorkspace = await fs.realpath(workspace);
  const realFile = await fs.realpath(cursor);
  const relative = path.relative(realWorkspace, realFile);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) fail('PATH_ESCAPE', 'Resolved output escapes the workspace.');
  return records;
}

async function readStable(workspace, parts, wantsJson) {
  const beforePath = await inspectPath(workspace, parts);
  const filename = beforePath.at(-1).path;
  // O_NOFOLLOW strengthens final-component protection where the platform supports it.
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || !sameFile(before, beforePath.at(-1).stat)) fail('FILE_CHANGED', 'Artifact changed while opening it; retry validation after writers stop.');
    if (wantsJson && before.size > BigInt(MAX_JSON_BYTES)) fail('JSON_TOO_LARGE', 'JSON artifact exceeds the 32 MiB validation limit.');
    const hash = crypto.createHash('sha256');
    const chunks = [];
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk); size += chunk.length;
      if (wantsJson) {
        if (size > MAX_JSON_BYTES) fail('JSON_TOO_LARGE', 'JSON artifact exceeds the 32 MiB validation limit.');
        chunks.push(chunk);
      }
    }
    const after = await handle.stat({ bigint: true });
    const afterPath = await inspectPath(workspace, parts);
    if (!sameFile(before, after) || !sameFile(after, afterPath.at(-1).stat) || BigInt(size) !== after.size ||
        beforePath.some((entry, index) => !sameIdentity(entry.stat, afterPath[index].stat)))
      fail('FILE_CHANGED', 'Artifact or parent changed during validation; retry after writers stop.');
    return { bytes: size, sha256: hash.digest('hex'), jsonBytes: wantsJson ? Buffer.concat(chunks) : undefined };
  } finally { await handle.close(); }
}

/**
 * Validate public output requirements. No mutation or hidden-oracle access.
 * Result diagnostics contain public schema paths and structural facts, not file
 * contents or rejected values. Hashes describe the checked byte snapshot only.
 */
export async function validateArtifacts(workspace, contract) {
  const result = { schemaVersion: 1, passed: false, checks: [], outputs: [], hashes: {} };
  const add = (passed, code, message, artifactPath = null, instancePath = undefined) => {
    result.checks.push({ passed, code, message, path: artifactPath, ...(instancePath === undefined ? {} : { instancePath }) });
  };
  let outputs;
  try {
    if (typeof workspace !== 'string' || !workspace || !plainObject(contract) || contract.schemaVersion !== 1 ||
        !Array.isArray(contract.outputs) || !contract.outputs.length || contract.outputs.length > 256 ||
        Object.keys(contract).some(key => !['schemaVersion', 'outputs'].includes(key)))
      fail('INVALID_CONTRACT', 'Contract requires schemaVersion:1 and 1–256 output definitions.');
    const seen = new Set();
    outputs = contract.outputs.map(output => {
      if (!plainObject(output) || Object.keys(output).some(key => !['path', 'json'].includes(key))) fail('INVALID_CONTRACT', 'Output definition accepts only path and optional json schema.');
      const parts = relativeParts(output.path);
      const key = parts.join('/').toLowerCase();
      if (seen.has(key)) fail('INVALID_CONTRACT', 'Duplicate/aliased output path in contract.');
      seen.add(key);
      if (output.json !== undefined) validateSchema(output.json);
      return { ...output, parts };
    });
  } catch (error) {
    add(false, error.code ?? 'INVALID_CONTRACT', error instanceof ContractError ? error.message : 'Invalid public artifact contract.');
    return result;
  }
  const root = path.resolve(workspace);
  for (const output of outputs) {
    const start = result.checks.length;
    const report = { path: output.path, passed: false, bytes: null, sha256: null };
    result.outputs.push(report);
    try {
      const snapshot = await readStable(root, output.parts, output.json !== undefined);
      report.bytes = snapshot.bytes;
      report.sha256 = snapshot.sha256;
      Object.defineProperty(result.hashes, output.path, { value: snapshot.sha256, enumerable: true });
      add(true, 'REGULAR_STABLE_FILE', 'Regular artifact read with a stable byte hash.', output.path);
      add(snapshot.bytes > 0, 'NONEMPTY_FILE', 'Artifact must be nonempty.', output.path);
      if (output.json !== undefined && snapshot.bytes > 0) {
        let value;
        try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(snapshot.jsonBytes).replace(/^\uFEFF/, '')); }
        catch { fail('INVALID_JSON', 'Artifact must contain valid UTF-8 JSON.'); }
        add(true, 'VALID_JSON', 'Artifact contains valid UTF-8 JSON.', output.path);
        checkJson(value, output.json, (passed, code, message, at) => add(passed, code, message, output.path, at));
      }
    } catch (error) {
      const code = error instanceof ContractError ? error.code : error.code === 'ENOENT' ? 'MISSING_FILE' : error.code === 'ELOOP' ? 'REPARSE_PATH' : 'FILE_READ_ERROR';
      const message = error instanceof ContractError ? error.message : code === 'MISSING_FILE' ? 'Required artifact or parent directory is missing.' : 'Artifact could not be read safely.';
      add(false, code, message, output.path);
    }
    report.passed = result.checks.slice(start).every(check => check.passed);
  }
  result.passed = result.checks.length > 0 && result.checks.every(check => check.passed);
  return result;
}
