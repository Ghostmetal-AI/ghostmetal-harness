import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Journal, AssuranceError, atomicWrite, fileHash, managedPath, requireHash, requireString, sha256 } from './storage.mjs';
export { AssuranceError, sha256 } from './storage.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
function canonicalRelativeKey(workspaceRoot, targetPath) {
  let base = path.resolve(workspaceRoot);
  try { base = fsSync.realpathSync.native(base); } catch {}
  const rel = path.relative(base, targetPath).replaceAll('\\', '/');
  return process.platform === 'win32' || process.platform === 'darwin' ? rel.toLowerCase() : rel;
}
function taskRef(task) {
  if (!task || !Number.isInteger(task.revision) || task.revision < 0) throw new AssuranceError('INVALID_INPUT', 'task.revision must be a nonnegative integer');
  return { teamId: requireString(task.teamId, 'teamId', 200), taskId: requireString(task.taskId, 'taskId', 200), revision: task.revision };
}
export class ArtifactLedger {
  constructor({ stateDir, workspaceRoot, getTask, lockTimeoutMs, faultHook } = {}) {
    if (!stateDir || !workspaceRoot) throw new AssuranceError('INVALID_INPUT', 'stateDir and workspaceRoot are required');
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.journal = new Journal(stateDir, { lockTimeoutMs, binding: { kind: 'artifact-ledger', workspaceRoot: this.workspaceRoot } });
    this.getTask = getTask; this.faultHook = faultHook;
  }
  async state() {
    const events = await this.journal.read(); const artifacts = {};
    for (const e of events) if (e.payload?.artifact) artifacts[e.payload.artifact.id] = e.payload.artifact;
    return { schemaVersion: 1, taskStatusesManaged: false, artifacts, events };
  }
  async authority(task, owner) {
    const ref = taskRef(task); requireString(owner, 'owner', 200);
    if (typeof this.getTask !== 'function') throw new AssuranceError('TASK_AUTHORITY_REQUIRED', 'Configure getTask against the existing task board before mutation');
    const current = await this.getTask(ref.teamId, ref.taskId);
    if (!current || current.revision !== ref.revision || current.owner !== owner || current.status !== 'in_progress') throw new AssuranceError('TASK_STALE', 'Task board owner/revision/status does not authorize this write', { supplied: ref });
    return ref;
  }
  async bindArtifact({ task, owner, relativePath, expectedHash }) {
    requireHash(expectedHash, 'expectedHash', true);
    return await this.journal.withLock(async () => {
      const ref = await this.authority(task, owner);
      const target = await managedPath(this.workspaceRoot, relativePath);
      const actual = await fileHash(target);
      if (actual !== expectedHash) throw new AssuranceError('STALE_ARTIFACT', 'Workspace content changed before binding', { actual, expectedHash });
      const canonicalRel = canonicalRelativeKey(this.workspaceRoot, target);
      const id = sha256(`${ref.teamId}\0${canonicalRel}`);
      const old = (await this.state()).artifacts[id];
      if (old?.pendingPublish) throw new AssuranceError('RECOVERY_REQUIRED', 'Pending publication must be recovered first');
      if (old?.owner && (old.owner !== owner || old.task.taskId !== ref.taskId)) throw new AssuranceError('ARTIFACT_OWNED', 'Artifact belongs to another owner/task');
      if (old && old.acceptedHash !== actual) throw new AssuranceError('STALE_ARTIFACT', 'Binding cannot silently accept an external file change');
      const artifact = { id, relativePath, task: ref, owner, acceptedHash: actual, generation: old?.generation ?? 0, candidates: old?.candidates ?? {}, pendingPublish: null, handoff: old?.handoff ?? null };
      await this.journal.append('artifact_bound', { artifact });
      return clone(artifact);
    });
  }
  async stageCandidate({ artifactId, task, owner, expectedBaseHash, content }) {
    requireHash(expectedBaseHash, 'expectedBaseHash', true);
    if (!(typeof content === 'string' || Buffer.isBuffer(content))) throw new AssuranceError('INVALID_INPUT', 'content must be a string or Buffer');
    return await this.journal.withLock(async () => {
      const ref = await this.authority(task, owner);
      const artifact = await this.owned(artifactId, ref, owner);
      const target = await managedPath(this.workspaceRoot, artifact.relativePath);
      if (artifact.acceptedHash !== expectedBaseHash || await fileHash(target) !== expectedBaseHash) throw new AssuranceError('STALE_ARTIFACT', 'Candidate was based on stale content');
      const bytes = Buffer.from(content); const hash = sha256(bytes);
      const candidateFile = path.join(this.journal.root, 'candidates', hash);
      if (await fileHash(candidateFile) !== hash) await atomicWrite(candidateFile, bytes);
      artifact.task = ref;
      artifact.candidates[hash] = { hash, baseHash: expectedBaseHash, stagedBy: owner, at: new Date().toISOString() };
      await this.journal.append('candidate_staged', { artifact, candidateHash: hash });
      return { artifactId, candidateHash: hash, baseHash: expectedBaseHash };
    });
  }
  async owned(id, task, owner) {
    const artifact = (await this.state()).artifacts[id];
    if (!artifact || artifact.owner !== owner || artifact.task.teamId !== task.teamId || artifact.task.taskId !== task.taskId) throw new AssuranceError('ARTIFACT_OWNED', 'Artifact is not bound to this owner and task');
    if (artifact.pendingPublish) throw new AssuranceError('RECOVERY_REQUIRED', 'Pending publication must be recovered first');
    return artifact;
  }
  async publishCandidate({ artifactId, task, owner, candidateHash, expectedBaseHash }) {
    requireHash(candidateHash, 'candidateHash'); requireHash(expectedBaseHash, 'expectedBaseHash', true);
    return await this.journal.withLock(async () => {
      const ref = await this.authority(task, owner); const artifact = await this.owned(artifactId, ref, owner);
      const candidate = artifact.candidates[candidateHash];
      if (!candidate || candidate.baseHash !== expectedBaseHash || artifact.acceptedHash !== expectedBaseHash) throw new AssuranceError('STALE_ARTIFACT', 'Candidate/base does not match accepted state');
      const target = await managedPath(this.workspaceRoot, artifact.relativePath);
      if (await fileHash(target) !== expectedBaseHash) throw new AssuranceError('STALE_ARTIFACT', 'Workspace changed outside the ledger');
      const bytes = await fs.readFile(path.join(this.journal.root, 'candidates', candidateHash));
      if (sha256(bytes) !== candidateHash) throw new AssuranceError('CANDIDATE_CORRUPT', 'Staged candidate hash mismatch');
      artifact.task = ref;
      artifact.pendingPublish = { baseHash: expectedBaseHash, candidateHash, startedAt: new Date().toISOString() };
      await this.journal.append('publish_started', { artifact });
      // This protects cooperating writers. External shell writes are not blocked.
      if (await fileHash(target) !== expectedBaseHash) throw new AssuranceError('RECOVERY_REQUIRED', 'Workspace changed during publication; recovery required');
      await this.authority(task, owner);
      await atomicWrite(target, bytes);
      if (this.faultHook) await this.faultHook('after_replace', clone(artifact));
      artifact.acceptedHash = candidateHash; artifact.generation += 1; artifact.pendingPublish = null;
      await this.journal.append('publish_committed', { artifact });
      return { artifactId, acceptedHash: candidateHash, generation: artifact.generation };
    });
  }
  async recoverPublication({ artifactId, task, owner }) {
    return await this.journal.withLock(async () => {
      const ref = await this.authority(task, owner); const artifact = (await this.state()).artifacts[artifactId];
      if (!artifact || artifact.owner !== owner || artifact.task.taskId !== ref.taskId || artifact.task.teamId !== ref.teamId) throw new AssuranceError('ARTIFACT_OWNED', 'Recovery requires the bound owner/task');
      if (!artifact.pendingPublish) return { recovered: false, reason: 'no_pending_publication' };
      const actual = await fileHash(await managedPath(this.workspaceRoot, artifact.relativePath));
      const pending = artifact.pendingPublish;
      if (actual === pending.candidateHash) {
        artifact.acceptedHash = actual; artifact.generation += 1; artifact.pendingPublish = null; artifact.task = ref;
        await this.journal.append('publish_recovered_committed', { artifact });
        return { recovered: true, disposition: 'committed', acceptedHash: actual };
      }
      if (actual === pending.baseHash) {
        artifact.pendingPublish = null; artifact.task = ref;
        await this.journal.append('publish_recovered_aborted', { artifact });
        return { recovered: true, disposition: 'aborted', acceptedHash: actual };
      }
      throw new AssuranceError('RECOVERY_CONFLICT', 'Workspace matches neither pending candidate nor prior accepted content; no overwrite performed', { actual });
    });
  }
  async setHandoff({ artifactId, task, owner, summary, evidenceRefs = [] }) {
    requireString(summary, 'handoff summary', 8000);
    if (!Array.isArray(evidenceRefs) || evidenceRefs.length > 30 || evidenceRefs.some(x => typeof x !== 'string' || x.length > 1024)) throw new AssuranceError('INVALID_INPUT', 'evidenceRefs must contain at most 30 bounded references');
    return await this.journal.withLock(async () => {
      const ref = await this.authority(task, owner); const artifact = await this.owned(artifactId, ref, owner);
      artifact.task = ref; artifact.handoff = { summary, evidenceRefs, at: new Date().toISOString() };
      await this.journal.append('handoff_updated', { artifact });
      return clone(artifact.handoff);
    });
  }
  async releaseArtifact({ artifactId, task, owner }) {
    return await this.journal.withLock(async () => {
      const ref = await this.authority(task, owner); const artifact = await this.owned(artifactId, ref, owner);
      artifact.owner = null; artifact.task = ref;
      await this.journal.append('artifact_released', { artifact });
      return { artifactId, released: true, taskStatusChanged: false };
    });
  }
  async recoverDeadLock(options) { return await this.journal.recoverDeadLock(options); }
}
