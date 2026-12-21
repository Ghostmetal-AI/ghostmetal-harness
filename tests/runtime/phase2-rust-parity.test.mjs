import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { MemoryStore, normalizeProject } from '../../plugins/ghostmetal-memory/store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('Phase 2 Rust memory.rs matches Node MemoryStore SQLite schema, PRAGMAs, and FTS5 contract', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-phase2-parity-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const dbPath = path.join(dir, 'memory.sqlite');
  const projectDir = path.join(dir, 'workspace');
  await fs.mkdir(projectDir, { recursive: true });

  const store = new MemoryStore({ databasePath: dbPath });
  const record = store.put({
    key: 'rust-parity',
    text: 'Проверяем чёткую совместимость SQLite между Node и Rust',
    category: 'project',
    scope: 'project',
    project: projectDir,
    keywords: ['sqlite', 'rust', 'parity'],
    source: { sessionId: 'sess-1', eventId: 'evt-1', quote: 'Synthetic quote' },
    confidence: 0.9,
  });
  assert.equal(record.project, normalizeProject(projectDir));
  store.db.close();

  // Verify the on-disk SQLite file properties directly
  const rawDb = new DatabaseSync(dbPath);
  const appId = rawDb.prepare('PRAGMA application_id').get().application_id;
  const userVer = rawDb.prepare('PRAGMA user_version').get().user_version;
  const tables = rawDb
    .prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name IN ('memories','memory_fts','processed_sources') ORDER BY name")
    .all();
  rawDb.close();

  assert.equal(appId, 1196240205);
  assert.equal(userVer, 1);
  assert.deepEqual(tables.map((r) => r.name), ['memories', 'memory_fts', 'processed_sources']);
  assert.match(tables.find((r) => r.name === 'memory_fts').sql, /fts5\(/i);
  assert.match(tables.find((r) => r.name === 'memory_fts').sql, /contentless_delete=1/i);
  assert.match(tables.find((r) => r.name === 'memory_fts').sql, /tokenize='unicode61'/i);

  // Verify Rust memory.rs preserves exact PRAGMA application_id, user_version, and FTS5 DDL
  const memoryRs = await fs.readFile(path.join(ROOT, 'src-tauri/src/memory.rs'), 'utf8');
  assert.match(memoryRs, /1_196_240_205/);
  assert.match(memoryRs, /CREATE TABLE IF NOT EXISTS memories/);
  assert.match(memoryRs, /CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5/);
  assert.match(memoryRs, /contentless_delete=1/);
  assert.match(memoryRs, /tokenize='unicode61'/);
  assert.match(memoryRs, /CREATE TABLE IF NOT EXISTS processed_sources/);
  assert.match(memoryRs, /PRAGMA secure_delete=ON/);
});

test('Phase 2 workspace.rs and transport.rs satisfy GhostMetal security, skip-dir, and billing-safety contracts', async () => {
  const workspaceRs = await fs.readFile(path.join(ROOT, 'src-tauri/src/workspace.rs'), 'utf8');
  for (const dirName of ['.git', 'node_modules', '.venv', '__pycache__', '.build', 'target']) {
    assert.ok(workspaceRs.includes(`"${dirName}"`), `workspace.rs should exclude ${dirName}`);
  }
  assert.match(workspaceRs, /contains_secret/);
  assert.match(workspaceRs, /WalkBuilder/);

  const transportRs = await fs.readFile(path.join(ROOT, 'src-tauri/src/transport.rs'), 'utf8');
  assert.match(transportRs, /Policy::none\(\)/);
  assert.match(transportRs, /TRANSPORT_OUTCOME_UNKNOWN/);
  assert.match(transportRs, /автоматический повтор не выполнен/);
  assert.match(transportRs, /without finish_reason/);
  assert.match(transportRs, /x-session-affinity/);
  assert.match(transportRs, /prompt_cache_key/);
  assert.match(transportRs, /CancellationToken/);
});

test('lib.rs wires all Phase 1 and Phase 2 Tauri IPC commands and capabilities allow 127.0.0.1', async () => {
  const libRs = await fs.readFile(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
  const expectedCommands = [
    'sidecar::sidecar_bootstrap',
    'sidecar::sidecar_status',
    'vault::vault_get',
    'vault::vault_set',
    'vault::vault_delete',
    'vault::vault_migrate_dpapi',
    'pty::pty_spawn',
    'pty::pty_write',
    'pty::pty_resize',
    'pty::pty_kill',
    'proxy::proxy_system_settings',
    'updater::updater_status',
    'memory::memory_put',
    'memory::memory_search',
    'memory::memory_list',
    'memory::memory_delete',
    'memory::memory_status',
    'workspace::workspace_search',
    'workspace::workspace_index_stats',
    'transport::transport_chat_stream',
    'transport::transport_cancel',
    'transport::transport_telemetry_snapshot',
  ];
  for (const cmd of expectedCommands) {
    assert.ok(libRs.includes(cmd), `lib.rs missing IPC handler: ${cmd}`);
  }
  assert.match(libRs, /transport_mgr\.cancel_all\(\)/);

  const cap = JSON.parse(await fs.readFile(path.join(ROOT, 'src-tauri/capabilities/default.json'), 'utf8'));
  assert.ok(cap.remote?.urls?.includes('http://127.0.0.1:*'));
});
