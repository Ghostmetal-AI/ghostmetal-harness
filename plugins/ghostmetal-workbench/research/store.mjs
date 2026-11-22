import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
export class EvidenceStore {
  constructor(databasePath,scope) {
    fs.mkdirSync(path.dirname(databasePath),{recursive:true});
    this.path=databasePath;this.scope=scope;this.db=new DatabaseSync(databasePath);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS evidence_records(id TEXT PRIMARY KEY, scope TEXT NOT NULL, claim TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS evidence_scope_date ON evidence_records(scope,created_at DESC);
      CREATE TABLE IF NOT EXISTS evidence_sources(id TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence_links(record_id TEXT NOT NULL, source_id TEXT NOT NULL, locator TEXT NOT NULL, relation TEXT NOT NULL, PRIMARY KEY(record_id,source_id,locator,relation));
      CREATE VIRTUAL TABLE IF NOT EXISTS evidence_fts USING fts5(id UNINDEXED,scope UNINDEXED,claim,terms,tokenize='unicode61');`);
  }
  record(body,{kind='manual',trusted=false}={}) {
    const record={...body,id:body.id || randomUUID(),scope:this.scope,label:trusted?body.label:'unverifiable',kind,createdAt:new Date().toISOString()};
    if (!record.claim || record.claim.length>12000) throw new Error('Claim is required and must be <=12000 characters');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO evidence_records VALUES(?,?,?,?,?,?,?)').run(record.id,this.scope,record.claim,record.label,kind,JSON.stringify(record),record.createdAt);
      const terms=(record.sources || []).map(s=>[s.title,s.doi,s.pmid,s.authors].filter(Boolean).join(' ')).join('\n');
      this.db.prepare('INSERT INTO evidence_fts VALUES(?,?,?,?)').run(record.id,this.scope,record.claim,terms);
      for(const source of record.sources || []) {
        this.db.prepare('INSERT INTO evidence_sources VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at').run(source.id,JSON.stringify(source),record.createdAt);
        this.db.prepare('INSERT OR IGNORE INTO evidence_links VALUES(?,?,?,?)').run(record.id,source.id,source.readScope || 'metadata','bibliographic-context');
        for(const a of record.channels || []) for(const e of a.assessment?.evidence || []) if(e.sourceId===source.id)
          this.db.prepare('INSERT OR IGNORE INTO evidence_links VALUES(?,?,?,?)').run(record.id,source.id,e.locator||source.readScope,e.relation||a.assessment.verdict);
      }
      this.db.exec('COMMIT');return record;
    } catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  search(query='',limit=10) {
    limit=Math.max(1,Math.min(50,Number(limit)||10));
    const terms=String(query).match(/[\p{L}\p{N}]+/gu)?.slice(0,20).map(t=>'"'+t+'"*').join(' OR ');
    if(!terms) return this.db.prepare('SELECT body FROM evidence_records WHERE scope=? ORDER BY created_at DESC LIMIT ?').all(this.scope,limit).map(x=>JSON.parse(x.body));
    return this.db.prepare('SELECT r.body FROM evidence_fts f JOIN evidence_records r ON r.id=f.id WHERE evidence_fts MATCH ? AND r.scope=? ORDER BY rank LIMIT ?').all(terms,this.scope,limit).map(x=>JSON.parse(x.body));
  }
  status(){return {databasePath:this.path,scope:this.scope,recordCount:this.db.prepare('SELECT count(*) n FROM evidence_records WHERE scope=?').get(this.scope).n,sourceCount:this.db.prepare('SELECT count(DISTINCT l.source_id) n FROM evidence_links l JOIN evidence_records r ON r.id=l.record_id WHERE r.scope=?').get(this.scope).n};}
  close(){this.db.close();}
}
export function fingerprintArtifact(filename,allowedRoots) {
  if(!filename)return null;
  const absolute=fs.realpathSync(filename);
  const allowed=allowedRoots.some(root=>{
    const relative=path.relative(fs.realpathSync(root),absolute);
    return relative==='' || (!relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative));
  });
  if(!allowed)throw new Error('Artifact is outside configured project roots');
  const stat=fs.statSync(absolute);
  if(!stat.isFile() || stat.size>200*1024*1024)throw new Error('Artifact must be a file <=200 MiB');
  return {path:absolute,sha256:hash(fs.readFileSync(absolute)),bytes:stat.size,modifiedAt:stat.mtime.toISOString()};
}
