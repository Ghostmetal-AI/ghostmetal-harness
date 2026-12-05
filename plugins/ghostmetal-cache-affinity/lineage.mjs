import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomBytes} from 'node:crypto';

export const legacyKey = id => 'gm-' + createHash('sha256').update(String(id)).digest('hex').slice(0,40);
const randomKey = () => 'gm-' + randomBytes(20).toString('hex');
const validKey = key => typeof key === 'string' && /^gm-[a-f0-9]{40}$/.test(key);

// Per-session random affinity keys preserve prompt caching within a session
// without leaking cross-fork lineage correlation unless explicitly opted in.
export function createLineageKeys({file, lookupHeader, maxEntries=2048, shareAcrossForks=false}) {
  const bindings = new Map();
  try {
    const saved = JSON.parse(fs.readFileSync(file,'utf8'));
    for (const [id,key] of Object.entries(saved.bindings ?? {})) {
      if (typeof id === 'string' && id.startsWith('session-') && validKey(key)) bindings.set(id,key);
    }
  } catch {}
  function save() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file+'.next',JSON.stringify({version:1,bindings:Object.fromEntries(bindings)}),{mode:0o600});
      fs.renameSync(file+'.next',file);
    } catch {}
  }
  function keyFor(id) {
    if (bindings.has(id)) return bindings.get(id);
    if (!shareAcrossForks) {
      const key = randomKey();
      bindings.set(id, key);
      while (bindings.size > maxEntries) bindings.delete(bindings.keys().next().value);
      save();
      return key;
    }
    const family = [], seen = new Set();
    let current = id, key;
    while (current && !seen.has(current) && family.length < 64) {
      if (bindings.has(current)) {key=bindings.get(current);break;}
      seen.add(current);family.push(current);
      current=lookupHeader(current)?.parentSession;
    }
    key ??= randomKey();
    for (const member of family) bindings.set(member,key);
    while (bindings.size > maxEntries) bindings.delete(bindings.keys().next().value);
    save();
    return key;
  }
  return {keyFor,bindings};
}
