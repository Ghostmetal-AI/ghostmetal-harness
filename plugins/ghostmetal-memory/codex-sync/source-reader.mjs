import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const HEADER_LIMIT = 2 * 1024 * 1024;
const CHUNK_SIZE = 256 * 1024;
const ANCHOR_SIZE = 256;
const DEFAULT_LINE_LIMIT = 4 * 1024 * 1024;
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const canonicalPath = (value) => path.resolve(value).toLocaleLowerCase('en-US');
const timestampMs = (value) => typeof value === 'number'
  ? (value < 1e12 ? value * 1000 : value)
  : Date.parse(value ?? '');

/** Enumerate names and metadata only; never read historical transcript bodies. */
export async function discoverRollouts(roots) {
  const found = [];
  const visit = async (directory) => {
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && /^rollout-.*\.jsonl$/i.test(entry.name)) found.push(full);
    }
  };
  for (const root of roots ?? []) await visit(path.resolve(root));
  return [...new Set(found.map((value) => path.resolve(value)))];
}

async function openInfo(sourcePath) {
  const handle = await fs.open(sourcePath, 'r');
  try {
    const stat = await handle.stat();
    const chunks = [];
    let position = 0;
    let complete = false;
    while (position < Math.min(stat.size, HEADER_LIMIT)) {
      // A small first-line read avoids reading unrelated transcript bodies each poll.
      const buffer = Buffer.alloc(Math.min(16 * 1024, stat.size - position, HEADER_LIMIT - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      const part = buffer.subarray(0, bytesRead);
      const newline = part.indexOf(10);
      chunks.push(newline >= 0 ? part.subarray(0, newline) : part);
      position += bytesRead;
      if (newline >= 0) { complete = true; break; }
    }
    if (!complete) return { handle, stat, header: null, headerHash: null };
    const line = Buffer.concat(chunks);
    let record;
    try { record = JSON.parse(line.toString('utf8')); } catch { record = null; }
    const header = record?.type === 'session_meta' ? record.payload : null;
    return { handle, stat, header, headerHash: sha256(line) };
  } catch (error) { await handle.close(); throw error; }
}

function isExcludedSource(header) {
  if (!header) return true;
  const source = header.source;
  if (header.thread_source === 'subagent' || (source && typeof source === 'object' && source.subagent)) return true;
  const labels = [header.thread_source, header.originator,
    typeof source === 'string' ? source : source?.type, source?.kind].filter(Boolean).join(' ');
  return /(?:^|[\s_-])(?:subagent|imported?|migration|vendor_import)(?:$|[\s_-])/i.test(labels)
    || Boolean(header.imported_from || header.importedFrom);
}

async function anchorAt(handle, offset) {
  if (!offset) return sha256('');
  const count = Math.min(ANCHOR_SIZE, offset);
  const data = Buffer.alloc(count);
  const { bytesRead } = await handle.read(data, 0, count, offset - count);
  return sha256(data.subarray(0, bytesRead));
}

async function baselineCursor(info, sourcePath) {
  const tail = Buffer.alloc(1);
  if (info.stat.size) await info.handle.read(tail, 0, 1, info.stat.size - 1);
  return {
    path: sourcePath,
    sessionId: info.header?.id ?? info.header?.session_id ?? null,
    cwd: info.header?.cwd ?? null,
    createdAt: info.header?.timestamp ?? null,
    headerHash: info.headerHash,
    offset: info.stat.size,
    discardUntilNewline: Boolean(info.stat.size && tail[0] !== 10),
    anchorHash: await anchorAt(info.handle, info.stat.size),
    excluded: isExcludedSource(info.header),
    observedSize: info.stat.size,
    observedMtimeMs: info.stat.mtimeMs,
  };
}

function identity(info, sourcePath) {
  return info.header?.id ?? info.header?.session_id ?? `path:${canonicalPath(sourcePath)}`;
}

/** First run intentionally baselines every existing transcript at EOF. */
export async function initializeSourceState({ roots, now = new Date().toISOString() }) {
  const state = { schemaVersion: 1, startedAt: new Date(now).toISOString(), files: {}, recentMessageIds: [] };
  for (const sourcePath of await discoverRollouts(roots)) {
    let info;
    try {
      info = await openInfo(sourcePath);
      if (!info.header) continue; // An incomplete new header is retried on the next run.
      const key = identity(info, sourcePath);
      if (!state.files[key] || state.files[key].observedSize < info.stat.size) {
        state.files[key] = await baselineCursor(info, sourcePath);
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    finally { await info?.handle.close(); }
  }
  return state;
}

const unsafeEnvelope = /^\s*(?:#\s*AGENTS\.md\s+instructions|<environment_context\b|<INSTRUCTIONS>|<external_codex_apps_open_page\b|<app-context\b)/i;

/** Extract only native human input; attached documents/tool text are never traversed. */
function candidateFromRecord(record, collectAssistantFinal) {
  const payload = record?.payload;
  if (collectAssistantFinal && record.type === 'response_item' && payload?.type === 'message'
    && payload.role === 'assistant' && (payload.phase === 'final_answer' || payload.channel === 'final')) {
    const text = (Array.isArray(payload.content) ? payload.content : [])
      .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
      .map((part) => part.text).join('\n');
    if (!text.trim()) return null;
    return { text, turnId: payload.internal_chat_message_metadata_passthrough?.turn_id ?? payload.turn_id ?? null,
      timestamp: record.timestamp ?? payload.internal_chat_message_metadata_passthrough?.create_time,
      kind: 'assistant.final' };
  }
  if (record.type === 'response_item' && payload?.type === 'message' && payload.role === 'user') {
    const metadata = payload.internal_chat_message_metadata_passthrough ?? {};
    const kinds = metadata.content_item_kinds;
    // Current Codex explicitly distinguishes typed text from injected AGENTS and environment messages.
    if (!Array.isArray(kinds) || !kinds.includes('user.text')) return null;
    const content = Array.isArray(payload.content) ? payload.content : [];
    const text = content.filter((part, index) =>
      kinds[index] === 'user.text' && (part.type === 'input_text' || part.type === 'text')
      && typeof part.text === 'string').map((part) => part.text).join('\n');
    if (!text.trim() || unsafeEnvelope.test(text)) return null;
    return { text, turnId: metadata.turn_id ?? payload.turn_id ?? null,
      timestamp: record.timestamp ?? metadata.create_time, kind: 'user.text' };
  }
  if (record.type === 'event_msg' && payload?.type === 'item_completed' && payload.item?.type === 'UserMessage') {
    const content = Array.isArray(payload.item.content) ? payload.item.content : [];
    const text = content.filter((part) => part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text).join('\n');
    if (!text.trim() || unsafeEnvelope.test(text)) return null;
    return { text, turnId: payload.turn_id ?? null,
      timestamp: record.timestamp ?? payload.completed_at_ms, kind: 'user.text' };
  }
  // Legacy local format. A user_message event is an input event, not an assistant summary.
  if (record.type === 'event_msg' && payload?.type === 'user_message' && typeof payload.message === 'string') {
    if (!payload.message.trim() || unsafeEnvelope.test(payload.message)) return null;
    return { text: payload.message, turnId: payload.turn_id ?? null,
      timestamp: record.timestamp, kind: 'user.text' };
  }
  return null;
}

async function scanFile({ info, cursor, budget, lineLimit, startedAtMs, seenIds, messages, assistantMessages,
  collectAssistantFinal, stats, warnings }) {
  let position = cursor.offset;
  let committed = cursor.offset;
  let partial = Buffer.alloc(0);
  let partialStart = position;
  let discard = Boolean(cursor.discardUntilNewline);
  let consumed = 0;
  // Finish a partially read line even at the byte budget, bounded by lineLimit.
  // This avoids rereading a large uncompleted line forever without persisting raw text.
  while (position < info.stat.size && (consumed < budget || partial.length > 0)) {
    const remaining = consumed < budget ? budget - consumed : Math.max(1, lineLimit - partial.length + 1);
    const count = Math.min(CHUNK_SIZE, info.stat.size - position, remaining);
    const buffer = Buffer.alloc(count);
    const { bytesRead } = await info.handle.read(buffer, 0, count, position);
    if (!bytesRead) break;
    const chunk = buffer.subarray(0, bytesRead);
    let local = 0;
    while (local < bytesRead) {
      const newline = chunk.indexOf(10, local);
      const end = newline < 0 ? bytesRead : newline;
      const piece = chunk.subarray(local, end);
      if (!discard) {
        if (partial.length + piece.length > lineLimit) {
          discard = true; partial = Buffer.alloc(0); stats.oversizedLines++;
        } else partial = partial.length ? Buffer.concat([partial, piece]) : Buffer.from(piece);
      }
      if (newline < 0) break;
      const absoluteEnd = position + newline + 1;
      if (!discard && partial.length) {
        let record;
        try { record = JSON.parse(partial.toString('utf8')); }
        catch { stats.invalidLines++; }
        if (record?.type === 'turn_context' && typeof record.payload?.cwd === 'string') cursor.cwd = record.payload.cwd;
        if (record) {
          const candidate = candidateFromRecord(record, collectAssistantFinal);
          if (candidate) {
            const candidateTime = timestampMs(candidate.timestamp);
            // Rewritten/rotated old files must not re-import pre-activation history.
            if (!Number.isFinite(candidateTime) || candidateTime < startedAtMs) stats.historicalMessagesSkipped++;
            else {
              const normalized = candidate.text.replace(/\r\n/g, '\n');
              const id = sha256(`${candidate.kind}\0${cursor.sessionId}\0${candidate.turnId ?? new Date(candidateTime).toISOString()}\0${normalized}`);
              if (!seenIds.has(id)) {
                seenIds.add(id);
                const destination = candidate.kind === 'assistant.final' ? assistantMessages : messages;
                destination.push({ id, ...candidate, timestamp: new Date(candidateTime).toISOString(),
                  threadId: cursor.sessionId, cwd: cursor.cwd, sourcePath: cursor.path,
                  byteStart: partialStart, byteEnd: absoluteEnd });
              } else stats.duplicateMessagesSkipped++;
            }
          }
        }
      }
      discard = false; partial = Buffer.alloc(0); committed = absoluteEnd;
      partialStart = absoluteEnd;
      local = newline + 1;
    }
    position += bytesRead; consumed += bytesRead;
    if (discard) { committed = position; partialStart = position; }
  }
  cursor.offset = committed;
  cursor.discardUntilNewline = discard;
  cursor.anchorHash = await anchorAt(info.handle, committed);
  cursor.observedSize = info.stat.size;
  cursor.observedMtimeMs = info.stat.mtimeMs;
  stats.bytesRead += consumed;
  if (partial.length && committed < position) stats.incompleteLines++;
  if (stats.oversizedLines) warnings.add('oversized transcript lines skipped');
}

/**
 * Pure checkpoint contract: the input state is not mutated. Persist nextState only
 * atomically with the durable pending queue, before sending anything to a model.
 */
export async function readIncremental({ roots, state, maxBytesPerFile = 8 * 1024 * 1024,
  maxTotalBytes = 32 * 1024 * 1024, maxLineBytes = DEFAULT_LINE_LIMIT, collectAssistantFinal = false }) {
  if (state?.schemaVersion !== 1 || !Number.isFinite(timestampMs(state.startedAt))) throw new Error('Invalid source-reader state');
  const nextState = structuredClone(state);
  nextState.files ??= {};
  const messages = [];
  const assistantMessages = [];
  const warnings = new Set();
  const stats = { filesFound: 0, filesScanned: 0, filesBaselined: 0, filesExcluded: 0, rotations: 0,
    bytesRead: 0, invalidLines: 0, incompleteLines: 0, oversizedLines: 0, duplicateMessagesSkipped: 0, historicalMessagesSkipped: 0 };
  const seenIds = new Set(state.recentMessageIds ?? []);
  const files = await discoverRollouts(roots);
  stats.filesFound = files.length;
  // Prefer the previously known path over archive duplicates of the same session.
  const knownPaths = new Set(Object.values(state.files).map((cursor) => canonicalPath(cursor.path)));
  files.sort((a, b) => Number(!knownPaths.has(canonicalPath(a))) - Number(!knownPaths.has(canonicalPath(b))));
  const handled = new Set();
  for (const sourcePath of files) {
    let info;
    try {
      info = await openInfo(sourcePath);
      if (!info.header) { warnings.add('incomplete or unsupported transcript header deferred'); continue; }
      const key = identity(info, sourcePath);
      if (handled.has(key)) continue;
      handled.add(key);
      let cursor = nextState.files[key];
      if (!cursor) {
        if (isExcludedSource(info.header) || !Number.isFinite(timestampMs(info.header.timestamp))
          || timestampMs(info.header.timestamp) < timestampMs(state.startedAt)) {
          nextState.files[key] = await baselineCursor(info, sourcePath);
          stats.filesBaselined++; continue;
        }
        cursor = { ...(await baselineCursor(info, sourcePath)), offset: 0,
          discardUntilNewline: false, anchorHash: sha256('') };
        nextState.files[key] = cursor;
      }
      cursor.path = sourcePath;
      if (isExcludedSource(info.header) || cursor.excluded) { stats.filesExcluded++; continue; }
      if (cursor.headerHash !== info.headerHash || info.stat.size < cursor.offset
        || cursor.anchorHash !== await anchorAt(info.handle, cursor.offset)) {
        cursor.offset = 0; cursor.discardUntilNewline = false;
        cursor.headerHash = info.headerHash;
        cursor.cwd = info.header.cwd ?? null;
        stats.rotations++;
      }
      if (cursor.offset >= info.stat.size || stats.bytesRead >= maxTotalBytes) continue;
      stats.filesScanned++;
      await scanFile({ info, cursor, budget: Math.min(maxBytesPerFile, maxTotalBytes - stats.bytesRead),
        lineLimit: maxLineBytes, startedAtMs: timestampMs(state.startedAt), seenIds, messages,
        assistantMessages, collectAssistantFinal, stats, warnings });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      warnings.add('transcript moved during scan; retry next run');
    } finally { await info?.handle.close(); }
  }
  nextState.recentMessageIds = [...seenIds].slice(-2048);
  return { nextState, messages, assistantMessages, stats, warnings: [...warnings] };
}
