import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {sidebarSession} from '../sidebar-session.mjs';

test('sidebar resolves native live and persisted metadata without trusting browser cwd', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gm-sidebar-scope-')));
  t.after(async () => {assert.equal(await fs.realpath(root), root); assert(path.basename(root).startsWith('gm-sidebar-scope-')); await fs.rm(root, {recursive: true, force: true});});
  const a = path.join(root, 'a'), b = path.join(root, 'b'); await Promise.all([fs.mkdir(a), fs.mkdir(b)]);
  let workspaces = [{path: a, sessionIds: ['live', 'stored']}], liveReads = 0, statReads = 0;
  const services = {
    workspaceRegistry: {list: () => workspaces},
    sessions: {get(id) { liveReads++; return id === 'live' ? {id, header: {id, cwd: a}} : undefined; }},
    sessionPersistence: {async stat(id) { statReads++; return {header: {id, cwd: a}}; }},
  };
  const ctx = {get: name => services[name]};
  assert.equal((await sidebarSession(ctx, {sessionId: 'live'})).id, 'live'); assert.equal(statReads, 0);
  assert.equal((await sidebarSession(ctx, {sessionId: 'stored'})).id, 'stored'); assert.equal(statReads, 1);
  const before = liveReads;
  await assert.rejects(sidebarSession(ctx, {sessionId: 'live', cwd: b}), /WORKSPACE_REQUEST_INVALID/);
  await assert.rejects(sidebarSession(ctx, {sessionId: 'unknown'}), /WORKSPACE_NOT_SELECTED/);
  await assert.rejects(sidebarSession(ctx, {}), /WORKSPACE_NOT_SELECTED/); assert.equal(liveReads, before);
  workspaces = [{path: b, sessionIds: ['live']}];
  await assert.rejects(sidebarSession(ctx, {sessionId: 'live'}), /WORKSPACE_NOT_SELECTED/);
  workspaces = [{path: a, sessionIds: ['stored']}];
  services.sessionPersistence.stat = async id => { workspaces = []; return {header: {id, cwd: a}}; };
  await assert.rejects(sidebarSession(ctx, {sessionId: 'stored'}), /WORKSPACE_NOT_SELECTED/);
});
