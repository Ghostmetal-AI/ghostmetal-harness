import fs from 'node:fs/promises';
import path from 'node:path';

const notSelected = () => Error('WORKSPACE_NOT_SELECTED: Select a chat in a workspace folder first.');
const canonical = async value => {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw notSelected();
  const resolved = await fs.realpath(value);
  if (resolved === path.parse(resolved).root || !(await fs.stat(resolved)).isDirectory()) throw notSelected();
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

/** Sidebar requests carry only an identity. Obtain cwd from native Host metadata,
 * never the browser, and require active workspace membership even in legacy profiles.
 * stat() reads the header only: it neither restores nor rewrites chat history.
 */
export async function sidebarSession(ctx, args) {
  const id = args?.sessionId;
  if (typeof id !== 'string' || !id || id.length > 256) throw notSelected();
  if (Object.keys(args).some(key => !['sessionId', 'query', 'limit', 'force'].includes(key))) throw Error('WORKSPACE_REQUEST_INVALID');
  const registry = ctx.get?.('workspaceRegistry');
  if (!registry?.list().some(workspace => workspace.sessionIds?.includes(id))) throw notSelected();
  const live = ctx.get?.('sessions')?.get(id);
  const header = live?.header ?? (await ctx.get?.('sessionPersistence')?.stat(id, {signal: ctx.invocation?.signal}))?.header;
  if (!header || (header.id !== undefined && header.id !== id)) throw notSelected();
  const project = await canonical(header.cwd);
  // Recheck membership after the asynchronous metadata/path reads.
  const members = registry.list().filter(workspace => workspace.sessionIds?.includes(id));
  for (const workspace of members) {
    if (await canonical(workspace.path) === project) return {id, header: {id, cwd: project}};
  }
  throw notSelected();
}
