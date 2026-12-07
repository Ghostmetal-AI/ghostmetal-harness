import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SemanticEngine,cosine,semanticRank} from './semantic.mjs';
import {settleWithSignal} from '../cancellation.mjs';
export {SemanticEngine,semanticRank};
export const LIBRARY_REVISION='2026-11-11-directory-watch-reconcile-v4';
const HERE=path.dirname(fileURLToPath(import.meta.url));
export const PRIMARY_PROJECT=null;
export const DEFAULT_ROOTS=Object.freeze([]);
const EXTENSIONS=new Set(['.pdf','.docx','.pptx','.xlsx','.txt','.md','.csv']);
const EXCLUDE=new Set(['.git','.codex','.agents','node_modules','venv','.venv','__pycache__','cache','.cache','models']);
const SECRETS=/(?:-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|(?<![a-z0-9_-])gm1_[a-z0-9_-]{10,}|\b(?:sk|ghp|gho|ghs|github_pat|hf|xox[baprs])[_-][a-z0-9_-]{10,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b|(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^/\s:@]+:[^/\s@]+@|\bbearer\s+[a-z0-9._~+\/-]{12,}|(?:api[_ -]?key|access[_ -]?token|password|пароль)\s*[:=]\s*["']?[^\s"']{8,})/i;
const STOP=new Set('и в на для с к по из а от у о об это что как где когда который the a an and or in of for to is are be i you'.split(' '));
export function normalizePath(value){let p=path.resolve(value);try{p=fs.realpathSync.native(p);}catch{}return process.platform==='win32'?p.toLowerCase():p;}
function inside(p,root){const rel=path.relative(root,p);return !rel || (!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));}
function digest(text){return createHash('sha256').update(text).digest('hex');}
function directoryStamp(stat){return stat?`${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.nlink}`:null;}
async function fileDigest(file,signal){const hash=createHash('sha256');for await(const data of fs.createReadStream(file,{signal}))hash.update(data);return hash.digest('hex');}
function terms(text){return [...new Set(String(text).normalize('NFKC').toLowerCase().replaceAll('ё','е').match(/[\p{L}\p{N}]+/gu)??[])].filter(x=>x.length>1&&!STOP.has(x)).slice(0,18);}
function ftsQuery(text){return terms(text).map(w=>'"'+w.slice(0,/[а-я]/u.test(w)?5:12)+'"*').join(' OR ');}
function chunkText(text,max=1500,overlap=160){const result=[];let offset=0;while(offset<text.length){let end=Math.min(text.length,offset+max);if(end<text.length){const cut=text.lastIndexOf(' ',end);if(cut>offset+max*.6)end=cut;}result.push(text.slice(offset,end));if(end===text.length)break;offset=end-overlap;}return result;}
async function defaultExtract(file,options){const {extractDocument}=await import('../documents/index.mjs');return extractDocument(file,options);}
function locatorText(locator={}){return locator.page?`page ${locator.page}`:locator.slide?`slide ${locator.slide}`:locator.sheet?`sheet ${locator.sheet}${locator.cellRange?' '+locator.cellRange:''}`:locator.type==='paragraph'?`paragraph ${locator.number??''}`:JSON.stringify(locator);}
/** Persistent per-project content library. All extraction is confined to explicitly configured canonical roots. */
export class Library {
  constructor({databasePath,roots=DEFAULT_ROOTS,cacheDir,extractor=defaultExtract,semantic,allowRemoteModels=false,onIndexed,maxFiles=10000,maxFileBytes=80*1024*1024,debounceMs=1800,reconcileMs=300000}={}) {
    if(!databasePath)throw new TypeError('databasePath is required');
    if(databasePath!==':memory:')fs.mkdirSync(path.dirname(databasePath),{recursive:true});
    this.roots=roots.map(r=>({project:normalizePath(r.project),path:normalizePath(r.path)}));
    if(this.roots.some(r=>r.path===path.parse(r.path).root))throw new Error('Filesystem root is not an allowed library scope');
    this.extractor=extractor;this.semantic=semantic??new SemanticEngine({cacheDir:cacheDir??path.join(HERE,'models'),allowRemoteModels});this.onIndexed=onIndexed;
    this.maxFiles=maxFiles;this.maxFileBytes=maxFileBytes;this.debounceMs=debounceMs;this.reconcileMs=reconcileMs;
    this.db=new DatabaseSync(databasePath);this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
    if(this.db.prepare('PRAGMA user_version').get().user_version>1)throw new Error('Document library schema is newer than this plugin');
    const app=this.db.prepare('PRAGMA application_id').get().application_id;
    const tables=this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    if((app&&app!==1196240706)||(!app&&tables.length))throw new Error('Database belongs to another application');
    this.db.exec(`PRAGMA application_id=1196240706;
      CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY,project TEXT NOT NULL,path TEXT NOT NULL,root TEXT NOT NULL,hash TEXT NOT NULL,size INTEGER NOT NULL,mtime REAL NOT NULL,revision INTEGER NOT NULL DEFAULT 1,format TEXT,metadata TEXT NOT NULL,warnings TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,indexed_at TEXT NOT NULL,UNIQUE(project,path));
      CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY,document_id TEXT NOT NULL,path TEXT NOT NULL,hash TEXT NOT NULL,revision INTEGER NOT NULL,change_kind TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chunks(rowid INTEGER PRIMARY KEY,document_id TEXT NOT NULL,text TEXT NOT NULL,locator TEXT NOT NULL,part INTEGER NOT NULL,embedding BLOB,embedding_model TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text,filename,content='',contentless_delete=1,tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS failures(project TEXT NOT NULL,path TEXT NOT NULL,error TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(project,path));
      CREATE TABLE IF NOT EXISTS library_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id);
      CREATE INDEX IF NOT EXISTS documents_project ON documents(project,deleted);
      PRAGMA user_version=1;`);
    this.watchers=[];this.watching=false;this.active=null;this.stopped=false;this.last=null;this.lastEmbeddingError=null;this.lastWatcherError=null;
  }
  rootsFor(project){return this.roots.filter(r=>project==null||r.project===normalizePath(project));}
  async walk(root,signal){const files=[];const failures=[];let complete=true;
    const visit=async(dir)=>{signal?.throwIfAborted();let entries;try{entries=await fsp.readdir(dir,{withFileTypes:true});}catch(error){complete=false;failures.push({path:dir,error:error.code??error.message});return;}
      for(const entry of entries){signal?.throwIfAborted();if(this.stopped) {complete=false;return;} if(entry.isSymbolicLink())continue;
        if(entry.isDirectory()){if(!EXCLUDE.has(entry.name.toLowerCase())){const d=path.join(dir,entry.name);let canonical;try{canonical=await fsp.realpath(d);}catch{continue;}if(inside(normalizePath(canonical),root.path))await visit(d);}}
        else if(entry.isFile()&&EXTENSIONS.has(path.extname(entry.name).toLowerCase())&&!entry.name.startsWith('~$')&&!/(?:^|[._ -])(?:secrets?|credentials?|tokens?|passwords?)(?:[._ -]|$)/i.test(entry.name)){
          const p=path.join(dir,entry.name);if(files.length>=this.maxFiles){complete=false;return;}try{const canonical=await fsp.realpath(p);if(inside(normalizePath(canonical),root.path))files.push({path:canonical,key:normalizePath(canonical),root});}catch(error){failures.push({path:p,error:error.code??error.message});complete=false;}}
      }};
    await visit(root.path);return {files,failures,complete};
  }
  async refresh(options={}){
    options.signal?.throwIfAborted();
    if(this.active){
      if(!options.signal)return this.active;
      // A waiting caller owns only its wait; cancelling it must not stop another refresh.
      try{await settleWithSignal(this.active,options.signal);}catch(error){options.signal.throwIfAborted();}
      return this.refresh(options);
    }
    this.stopped=false;this.refreshController=new AbortController();
    const signal=options.signal?AbortSignal.any([options.signal,this.refreshController.signal]):this.refreshController.signal;
    this.active=this._refresh({...options,signal}).finally(()=>{
    this.active=null;this.refreshController=null;this.progress=null;
    const pending=this.pendingRefresh;this.pendingRefresh=false;
    if(pending&&this.watching&&!this.stopped)this.scheduleRefresh?.();
  });return this.active;}
  async _refresh({project,limit=Infinity,force=false,embed=true,signal}={}){
    signal?.throwIfAborted();
    const startedAt=new Date().toISOString();const result={startedAt,finishedAt:null,scanned:0,indexed:0,unchanged:0,deleted:0,skipped:0,changed:[],errors:[],embedding:null};
    const roots=this.rootsFor(project);if(!roots.length)throw new Error('Project is not configured in the document library');
    let processed=0;
    for(const root of roots){this.progress={phase:'scan',root:root.path,scanned:result.scanned,indexed:result.indexed};const scan=await this.walk(root,signal);signal?.throwIfAborted();result.errors.push(...scan.failures);const seen=new Set(scan.files.map(f=>f.key));
      for(const file of scan.files){signal?.throwIfAborted();result.scanned++;this.progress={phase:'extract',path:file.path,scanned:result.scanned,indexed:result.indexed};if(this.stopped||processed>=limit){result.skipped++;continue;}const previous=this.db.prepare('SELECT * FROM documents WHERE project=? AND path=?').get(root.project,file.key);
        try{const stat=await fsp.stat(file.path);signal?.throwIfAborted();if(stat.size>this.maxFileBytes){result.skipped++;continue;}
          if(previous&&!previous.deleted&&!force&&previous.size===stat.size&&previous.mtime===stat.mtimeMs){this.db.prepare('DELETE FROM failures WHERE project=? AND path=?').run(root.project,file.key);result.unchanged++;continue;}
          processed++;const hash=await fileDigest(file.path,signal);signal?.throwIfAborted();
          if(previous&&!previous.deleted&&previous.hash===hash){this.db.prepare('UPDATE documents SET size=?,mtime=? WHERE id=?').run(stat.size,stat.mtimeMs,previous.id);this.db.prepare('DELETE FROM failures WHERE project=? AND path=?').run(root.project,file.key);result.unchanged++;continue;}
          const extraction=this.extractor(file.path,{ocr:'auto',maxChars:2000000,maxPages:1000,signal});
          const extracted=await (this.extractor===defaultExtract?extraction:settleWithSignal(extraction,signal,2500));signal?.throwIfAborted();
          const after=await fsp.stat(file.path);signal?.throwIfAborted();if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)throw new Error('Source changed while indexing; retry scheduled on next refresh');
          const chunks=[];for(const [groupIndex,group]of (extracted.chunks??[]).entries()){
            if(typeof group.text!=='string'||!group.text.trim())continue;
            if(SECRETS.test(group.text))continue;
            for(const [part,text]of chunkText(group.text.trim()).entries()) chunks.push({text,locator:{...(group.locator??{}),part:part+1,sourceChunk:groupIndex+1}});
          }
          if(!chunks.length)throw new Error('No searchable text extracted (empty, unsupported, or credential-like content)');
          let moved;
          if(!previous){const candidates=this.db.prepare('SELECT * FROM documents WHERE project=? AND hash=? AND path<>?').all(root.project,hash,file.key);moved=candidates.find(d=>!fs.existsSync(d.path)&&this.roots.some(r=>r.project===root.project&&inside(d.path,r.path)));}
          let old=previous??moved;let id=old?.id??randomUUID();let revision=(old?.revision??0)+1;let kind=moved?'moved':previous?'modified':'new';const now=new Date().toISOString();
          signal?.throwIfAborted();this.db.exec('BEGIN IMMEDIATE;');try{
            // Extraction awaits external helpers. Another instance (e.g. HMR overlap)
            // can commit this same file meanwhile: re-read under the write lock.
            const current=this.db.prepare('SELECT * FROM documents WHERE project=? AND path=?').get(root.project,file.key);
            if(current&&!current.deleted&&current.hash===hash){
              this.db.prepare('UPDATE documents SET size=?,mtime=? WHERE id=?').run(stat.size,stat.mtimeMs,current.id);
              this.db.prepare('DELETE FROM failures WHERE project=? AND path=?').run(root.project,file.key);
              this.db.exec('COMMIT;');result.unchanged++;continue;
            }
            if(current){old=current;id=current.id;revision=current.revision+1;kind='modified';}
            const rows=this.db.prepare('SELECT rowid FROM chunks WHERE document_id=?').all(id);for(const row of rows)this.db.prepare('DELETE FROM chunks_fts WHERE rowid=?').run(row.rowid);this.db.prepare('DELETE FROM chunks WHERE document_id=?').run(id);
            this.db.prepare('INSERT INTO documents(id,project,path,root,hash,size,mtime,revision,format,metadata,warnings,deleted,indexed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?) ON CONFLICT(id) DO UPDATE SET path=excluded.path,root=excluded.root,hash=excluded.hash,size=excluded.size,mtime=excluded.mtime,revision=excluded.revision,format=excluded.format,metadata=excluded.metadata,warnings=excluded.warnings,deleted=0,indexed_at=excluded.indexed_at').run(id,root.project,file.key,root.path,hash,stat.size,stat.mtimeMs,revision,extracted.format??path.extname(file.path).slice(1),JSON.stringify(extracted.metadata??{}),JSON.stringify(extracted.warnings??[]),now);
            this.db.prepare('INSERT INTO versions(document_id,path,hash,revision,change_kind,created_at) VALUES(?,?,?,?,?,?)').run(id,file.key,hash,revision,kind,now);
            for(const [part,chunk]of chunks.entries()){const ins=this.db.prepare('INSERT INTO chunks(document_id,text,locator,part) VALUES(?,?,?,?)').run(id,chunk.text,JSON.stringify(chunk.locator),part);this.db.prepare('INSERT INTO chunks_fts(rowid,text,filename) VALUES(?,?,?)').run(ins.lastInsertRowid,chunk.text,path.basename(file.path));}
            this.db.prepare('DELETE FROM failures WHERE project=? AND path=?').run(root.project,file.key);this.db.exec('COMMIT;');
          }catch(error){this.db.exec('ROLLBACK;');throw error;}
          const change={id,path:file.path,project:root.project,hash,previousHash:old?.hash??null,mtime:stat.mtimeMs,revision,kind,chunks:chunks.length};result.changed.push(change);result.indexed++;
          try{await this.onIndexed?.(change);}catch(error){result.errors.push({path:file.path,error:'onIndexed: '+error.message});}
          // Make useful semantic results available before a large first crawl ends.
          if(embed&&!this.stopped&&result.indexed%8===0&&this.semantic.status().mode==='ready'){
            try{await this.backfillEmbeddings({project:root.project,limit:64});}catch(error){this.lastEmbeddingError=String(error.message);}
          }
        }catch(error){signal?.throwIfAborted();const item={path:file.path,error:String(error.message).slice(0,500)};result.errors.push(item);this.db.prepare('INSERT INTO failures VALUES(?,?,?,?) ON CONFLICT(project,path) DO UPDATE SET error=excluded.error,at=excluded.at').run(root.project,file.key,item.error,new Date().toISOString());}
        await new Promise(resolve=>setImmediate(resolve));
      }
      // Only a fully enumerated root proves deletion; extraction failures never erase previous text.
      if(scan.complete&&!this.stopped){const existing=this.db.prepare('SELECT id,path,revision,hash FROM documents WHERE project=? AND root=? AND deleted=0').all(root.project,root.path);for(const doc of existing){if(!seen.has(doc.path)){this.db.prepare('UPDATE documents SET deleted=1 WHERE id=?').run(doc.id);this.db.prepare('INSERT INTO versions(document_id,path,hash,revision,change_kind,created_at) VALUES(?,?,?,?,?,?)').run(doc.id,doc.path,doc.hash,doc.revision,'deleted',new Date().toISOString());result.deleted++;}}}
    }
    if(embed&&!this.stopped){this.progress={phase:'embeddings',scanned:result.scanned,indexed:result.indexed};try{
      result.embedding={embedded:0,pending:0,model:this.semantic.model};
      do{const batch=await this.backfillEmbeddings({project,limit:256});result.embedding.embedded+=batch.embedded;result.embedding.pending=batch.pending??0;}while(!this.stopped&&result.embedding.pending>0);
    }catch(error){this.lastEmbeddingError=String(error.message);result.embedding={error:this.lastEmbeddingError,mode:'lexical_fallback'};}}
    signal?.throwIfAborted();result.finishedAt=new Date().toISOString();this.last=result;this.db.prepare("INSERT INTO library_meta(key,value) VALUES('lastRefresh',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify({...result,changed:result.changed.slice(-100),errors:result.errors.slice(-100)}));return result;
  }
  async backfillEmbeddings(options={}){if(this.embeddingActive)return this.embeddingActive;this.embeddingActive=this._backfillEmbeddings(options).finally(()=>{this.embeddingActive=null;});return this.embeddingActive;}
  async _backfillEmbeddings({project,limit=2000}={}){
    const p=project?normalizePath(project):null;const pending=this.db.prepare('SELECT c.rowid,c.text FROM chunks c JOIN documents d ON d.id=c.document_id WHERE d.deleted=0 AND (c.embedding IS NULL OR c.embedding_model<>?)'+(p?' AND d.project=?':'')+' ORDER BY c.rowid LIMIT ?').all(...[this.semantic.model,...(p?[p]:[]),limit]);
    if(!pending.length)return {embedded:0};await this.semantic.ready();let embedded=0;
    for(let i=0;i<pending.length&&!this.stopped;i+=8){const batch=pending.slice(i,i+8);const vectors=await this.semantic.embed(batch.map(c=>c.text),{priority:'background'});for(let j=0;j<batch.length;j++){const vector=Float32Array.from(vectors[j]);const update=this.db.prepare('UPDATE chunks SET embedding=?,embedding_model=? WHERE rowid=? AND text=?').run(Buffer.from(vector.buffer),this.semantic.model,batch[j].rowid,batch[j].text);embedded+=Number(update.changes);}if(this.progress)this.progress.embeddingBatchCompleted=embedded;await new Promise(resolve=>setImmediate(resolve));}
    const remaining=this.db.prepare('SELECT COUNT(*) n FROM chunks c JOIN documents d ON d.id=c.document_id WHERE d.deleted=0 AND (c.embedding IS NULL OR c.embedding_model<>?)'+(p?' AND d.project=?':'')).get(this.semantic.model,...(p?[p]:[])).n;
    return {embedded,pending:remaining,model:this.semantic.model};
  }
  async search(query,{project=PRIMARY_PROJECT,limit=8,minSemanticScore=.3}={}) {
    if(typeof project!=='string'||!project.trim())throw new Error('Project is not configured in the document library');
    const scope=normalizePath(project);if(!this.rootsFor(scope).length)throw new Error('Project is not configured in the document library');if(typeof query!=='string'||!query.trim())return {results:[],mode:'empty',warnings:[]};limit=Math.min(50,Math.max(1,Number(limit)||8));
    const expression=ftsQuery(query);let lexical=[];
    if(expression)lexical=this.db.prepare('SELECT c.rowid,c.text,c.locator,d.id,d.path,d.hash,d.revision,d.mtime,d.warnings,bm25(chunks_fts,1,2) rank FROM chunks_fts JOIN chunks c ON c.rowid=chunks_fts.rowid JOIN documents d ON d.id=c.document_id WHERE chunks_fts MATCH ? AND d.project=? AND d.deleted=0 ORDER BY rank LIMIT 100').all(expression,scope);
    const scores=new Map();lexical.forEach((row,i)=>scores.set(row.rowid,{row,score:1/(40+i+1),lexicalRank:i+1}));let semanticCount=0;const warnings=[];
    if(this.semantic.status().mode==='ready'){
      try{const [q]=await this.semantic.embed([query]);const candidates=this.db.prepare('SELECT c.rowid,c.text,c.locator,c.embedding,d.id,d.path,d.hash,d.revision,d.mtime,d.warnings FROM chunks c JOIN documents d ON d.id=c.document_id WHERE d.project=? AND d.deleted=0 AND c.embedding IS NOT NULL AND c.embedding_model=?').all(scope,this.semantic.model);
        const ranked=candidates.map(row=>{const bytes=row.embedding;const vector=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));return {row,similarity:cosine(q,vector)};}).filter(x=>x.similarity>=minSemanticScore).sort((a,b)=>b.similarity-a.similarity).slice(0,100);semanticCount=ranked.length;
        ranked.forEach(({row,similarity},i)=>{const old=scores.get(row.rowid)??{row,score:0};old.score+=1/(40+i+1);old.semanticScore=similarity;scores.set(row.rowid,old);});
      }catch(error){warnings.push('Semantic search unavailable: '+error.message);}
    }else warnings.push('Semantic embeddings are '+this.semantic.status().mode+'; using keyword search.');
    const results=[...scores.values()].sort((a,b)=>b.score-a.score).slice(0,limit).map(({row,score,lexicalRank,semanticScore})=>{const locator=JSON.parse(row.locator);const extractionFailure=this.db.prepare('SELECT error,at FROM failures WHERE project=? AND path=?').get(scope,row.path);return {stale:!!extractionFailure,extractionFailure:extractionFailure??null,documentId:row.id,path:row.path,filename:path.basename(row.path),text:row.text,locator,citation:`${row.path} (${locatorText(locator)})`,hash:row.hash,revision:row.revision,modifiedAt:new Date(row.mtime).toISOString(),score,lexicalRank,semanticScore,warnings:JSON.parse(row.warnings)};});
    return {results,mode:this.semantic.status().mode==='ready'?'hybrid':'lexical',semanticMatches:semanticCount,warnings};
  }
  document(id){const row=this.db.prepare('SELECT * FROM documents WHERE id=?').get(id);if(!row)return null;return {...row,metadata:JSON.parse(row.metadata),warnings:JSON.parse(row.warnings),versions:this.db.prepare('SELECT path,hash,revision,change_kind,created_at FROM versions WHERE document_id=? ORDER BY id DESC').all(id)};}
  status(){const persisted=this.db.prepare("SELECT value FROM library_meta WHERE key='lastRefresh'").get();return {libraryRevision:LIBRARY_REVISION,progress:this.progress??null,watcherError:this.lastWatcherError??null,roots:this.roots,documents:this.db.prepare('SELECT COUNT(*) n FROM documents WHERE deleted=0').get().n,deleted:this.db.prepare('SELECT COUNT(*) n FROM documents WHERE deleted=1').get().n,chunks:this.db.prepare('SELECT COUNT(*) n FROM chunks c JOIN documents d ON d.id=c.document_id WHERE d.deleted=0').get().n,embeddedChunks:this.db.prepare('SELECT COUNT(*) n FROM chunks c JOIN documents d ON d.id=c.document_id WHERE d.deleted=0 AND c.embedding IS NOT NULL AND c.embedding_model=?').get(this.semantic.model).n,failures:this.db.prepare('SELECT * FROM failures ORDER BY at DESC LIMIT 50').all(),semantic:this.semantic.status(),running:!!this.active,watching:this.watching,lastRefresh:this.last??(persisted?JSON.parse(persisted.value):null),lastEmbeddingError:this.lastEmbeddingError};}
  start({initialRefresh=true}={}){if(this.watching)return;this.stopped=false;this.watching=true;
    const generation=this.watchGeneration=(this.watchGeneration??0)+1;
    const schedule=()=>{
      if(this.stopped||!this.watching||this.watchGeneration!==generation)return;
      // A changed directory may already have been enumerated in the active crawl.
      // Preserve that event and reconcile once more immediately after it finishes.
      if(this.active){this.pendingRefresh=true;return;}
      clearTimeout(this.debounce);this.debounce=setTimeout(()=>{
        if(this.stopped||!this.watching||this.watchGeneration!==generation)return;
        if(this.active){this.pendingRefresh=true;return;}
        this.refresh().catch(error=>{this.lastWatcherError=error.message;});
      },this.debounceMs);this.debounce.unref?.();
    };
    this.scheduleRefresh=schedule;
    // fs.watch has no readiness event; an immediate first mutation can be lost
    // by FSEvents. Capture root metadata synchronously before registering it,
    // then reconcile metadata only (no content crawl) independently of events.
    const directoryStamps=new Map();
    for(const root of this.roots){
      try{directoryStamps.set(root.path,directoryStamp(fs.lstatSync(root.path,{bigint:true})));}catch{directoryStamps.set(root.path,null);}
      try{const watcher=fs.watch(root.path,{recursive:true},(event,name)=>{if(!name)return schedule();const parts=name.toString().split(/[\\/]/);if(parts.some(p=>EXCLUDE.has(p.toLowerCase())))return;if(event==='rename'||EXTENSIONS.has(path.extname(name.toString()).toLowerCase())||!path.extname(name.toString()))schedule();});watcher.on('error',error=>{this.lastWatcherError=error.message;});this.watchers.push(watcher);}catch(error){this.lastWatcherError=error.message;}
    }
    this.directoryPoll=setInterval(()=>{
      if(this.directoryPollActive||this.stopped||this.watchGeneration!==generation)return;
      this.directoryPollActive=Promise.all(this.roots.map(async root=>{
        let current=null;try{current=directoryStamp(await fsp.lstat(root.path,{bigint:true}));}catch(error){if(error.code!=='ENOENT')this.lastWatcherError=error.message;}
        if(this.stopped||this.watchGeneration!==generation)return;
        if(current!==directoryStamps.get(root.path)){directoryStamps.set(root.path,current);schedule();}
      })).finally(()=>{this.directoryPollActive=null;});
    },1000);this.directoryPoll.unref?.();
    this.interval=setInterval(schedule,this.reconcileMs);this.interval.unref?.();
    // Warm only weights asynchronously; never delay the chat handler waiting for model download.
    this.semantic.ready().then(()=>{if(!this.active&&!this.stopped)this.backfillEmbeddings().catch(error=>{this.lastEmbeddingError=error.message;});}).catch(error=>{this.lastEmbeddingError=error.message;});
    if(initialRefresh)this.initialRefreshTask=setImmediate(()=>{if(!this.stopped&&this.watchGeneration===generation)this.refresh().catch(error=>{this.lastWatcherError=error.message;});});
  }
  stop(){this.stopped=true;this.refreshController?.abort(new DOMException('Index stopped','AbortError'));this.watchGeneration=(this.watchGeneration??0)+1;this.pendingRefresh=false;clearImmediate(this.initialRefreshTask);clearTimeout(this.debounce);clearInterval(this.directoryPoll);clearInterval(this.interval);for(const watcher of this.watchers)watcher.close();this.watchers=[];this.watching=false;}
  async close(){this.stop();if(this.directoryPollActive)await this.directoryPollActive;if(this.active)await Promise.allSettled([this.active]);if(this.embeddingActive)await this.embeddingActive;await this.semantic.close();this.db.close();}
}


