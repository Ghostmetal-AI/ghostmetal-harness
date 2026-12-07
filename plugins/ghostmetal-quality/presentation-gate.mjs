import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {externalResourcePath} from './resources.mjs';
import {isStrictStatusRequest} from './status-command.mjs';
import {sanitizedChildEnv,assertPathWithinRoots} from '../ghostmetal-assurance/security.mjs';

const MAX_RELS_BYTES = 2 * 1024 * 1024;
function decodeXmlEntities(value){
  return String(value ?? '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, named) => {
    if (hex) { const cp = parseInt(hex, 16); return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; }
    if (dec) { const cp = parseInt(dec, 10); return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[named.toLowerCase()] ?? '';
  });
}
function decodeXmlBuffer(raw){
  if(raw.length>=2&&raw[0]===0xff&&raw[1]===0xfe)return raw.subarray(2).toString('utf16le');
  if(raw.length>=2&&raw[0]===0xfe&&raw[1]===0xff){
    const swapped=Buffer.from(raw.subarray(2));
    if(swapped.length%2===0)swapped.swap16();
    return swapped.toString('utf16le');
  }
  if(raw.includes(0))return raw.toString('utf16le').replace(/\0/g,'');
  return raw.toString('utf8');
}
function isSafeExternalHyperlink(type, target){
  if(!/\/relationships\/hyperlink$/i.test(type.trim()))return false;
  const clean=target.trim();
  if(!clean||/[\x00-\x1f\\]/.test(clean))return false;
  if(/^mailto:[^\s<>]+$/i.test(clean))return true;
  try{
    const parsed=new URL(clean);
    return (parsed.protocol==='https:'||parsed.protocol==='http:')&&!parsed.username&&!parsed.password;
  }catch{return false;}
}
export function rejectExternalOoxmlRelationships(filePath){
  const buf=fs.readFileSync(filePath);
  if(buf.length<22)throw Object.assign(new Error('Invalid OOXML archive: file too small.'),{code:'PPTX_INVALID_ARCHIVE'});
  let eocd=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--){
    if(buf.readUInt32LE(i)===0x06054b50){eocd=i;break;}
  }
  if(eocd<0)throw Object.assign(new Error('Invalid or unreadable OOXML archive (missing ZIP EOCD).'),{code:'PPTX_INVALID_ARCHIVE'});
  const cdEntries=buf.readUInt16LE(eocd+10);
  const cdSize=buf.readUInt32LE(eocd+12);
  const cdOffset=buf.readUInt32LE(eocd+16);
  if(cdEntries===0xffff||cdSize===0xffffffff||cdOffset===0xffffffff||cdOffset>eocd||cdOffset+cdSize>buf.length){
    throw Object.assign(new Error('Unsupported or corrupt OOXML ZIP directory (ZIP64 or truncated).'),{code:'PPTX_INVALID_ARCHIVE'});
  }
  let pos=cdOffset,seen=0;
  const end=cdOffset+cdSize;
  while(pos<end&&seen<cdEntries){
    if(pos+46>end||buf.readUInt32LE(pos)!==0x02014b50){
      throw Object.assign(new Error('Corrupt OOXML ZIP central directory header.'),{code:'PPTX_INVALID_ARCHIVE'});
    }
    const method=buf.readUInt16LE(pos+10);
    const compSize=buf.readUInt32LE(pos+20);
    const uncompSize=buf.readUInt32LE(pos+24);
    const nameLen=buf.readUInt16LE(pos+28);
    const extraLen=buf.readUInt16LE(pos+30);
    const commentLen=buf.readUInt16LE(pos+32);
    const localHeaderOffset=buf.readUInt32LE(pos+42);
    if(pos+46+nameLen+extraLen+commentLen>end){
      throw Object.assign(new Error('Truncated OOXML ZIP entry metadata.'),{code:'PPTX_INVALID_ARCHIVE'});
    }
    const name=buf.subarray(pos+46,pos+46+nameLen).toString('utf8');
    pos+=46+nameLen+extraLen+commentLen;
    seen++;
    if(!/\.rels$/i.test(name))continue;
    if(compSize===0xffffffff||uncompSize===0xffffffff||localHeaderOffset===0xffffffff||uncompSize>MAX_RELS_BYTES||localHeaderOffset+30>buf.length||buf.readUInt32LE(localHeaderOffset)!==0x04034b50){
      throw Object.assign(new Error(`Unreadable or oversized OOXML relationship part (${name}).`),{code:'PPTX_INVALID_ARCHIVE'});
    }
    const lNameLen=buf.readUInt16LE(localHeaderOffset+26);
    const lExtraLen=buf.readUInt16LE(localHeaderOffset+28);
    const dataStart=localHeaderOffset+30+lNameLen+lExtraLen;
    if(dataStart+compSize>buf.length){
      throw Object.assign(new Error(`Truncated OOXML relationship part (${name}).`),{code:'PPTX_INVALID_ARCHIVE'});
    }
    const slice=buf.subarray(dataStart,dataStart+compSize);
    let raw;
    try{
      if(method===0)raw=slice;
      else if(method===8)raw=zlib.inflateRawSync(slice,{maxOutputLength:MAX_RELS_BYTES});
      else throw new Error('Unsupported ZIP compression method '+method);
    }catch(error){
      throw Object.assign(new Error(`Failed to inspect OOXML relationship part (${name}): ${error.message}`),{code:'PPTX_INVALID_ARCHIVE'});
    }
    if(raw.length>MAX_RELS_BYTES)throw Object.assign(new Error(`OOXML relationship part exceeds size limit (${name}).`),{code:'PPTX_INVALID_ARCHIVE'});
    const xmlText=decodeXmlBuffer(raw);
    if(/<!(?:DOCTYPE|ENTITY)\b/i.test(xmlText)){
      throw Object.assign(new Error(`OOXML relationship part contains forbidden DTD/ENTITY declaration (${name}).`),{code:'PPTX_EXTERNAL_RELATIONSHIP_FORBIDDEN'});
    }
    let inspectedTags=0;
    for(const tagMatch of xmlText.matchAll(/<(?:[A-Za-z_][\w.-]*:)?Relationship\b([^>]*)>/gi)){
      inspectedTags++;
      const attrs={};
      for(const a of tagMatch[1].matchAll(/\b([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)){
        attrs[a[1].toLowerCase()]=decodeXmlEntities(a[2]??a[3]??'');
      }
      if(/^external$/i.test((attrs.targetmode??'').trim())){
        if(!isSafeExternalHyperlink(attrs.type??'',attrs.target??'')){
          throw Object.assign(new Error(`OOXML archive contains forbidden external relationship (${name}, type=${attrs.type||'unknown'}); external non-hyperlink or unsafe TargetMode links are blocked before native Office COM rendering.`),{code:'PPTX_EXTERNAL_RELATIONSHIP_FORBIDDEN'});
        }
      }
    }
    if(inspectedTags===0&&/TargetMode\s*=\s*["']\s*External\s*["']/i.test(xmlText)){
      throw Object.assign(new Error(`OOXML archive contains unparseable external relationship (${name}); blocked before native Office COM rendering.`),{code:'PPTX_EXTERNAL_RELATIONSHIP_FORBIDDEN'});
    }
  }
}

const execFileAsync=promisify(execFile);
const VERSION='pptx-native-visual-v3';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const hash=file=>sha(fs.readFileSync(file));
const readJSON=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const canonical=file=>fs.realpathSync.native(file).toLowerCase();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const schema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const rect=(s,text=false)=>{const a=text?s.text_bounds:s; return [a.left,a.top,a.left+a.width,a.top+a.height];};
const overflow=(a,b)=>({left:Math.max(0,b[0]-a[0]),top:Math.max(0,b[1]-a[1]),right:Math.max(0,a[2]-b[2]),bottom:Math.max(0,a[3]-b[3])});
const outside=(a,b)=>Math.max(...Object.values(overflow(a,b)))>1.5;
const intersect=(a,b)=>{const w=Math.min(a[2],b[2])-Math.max(a[0],b[0]),h=Math.min(a[3],b[3])-Math.max(a[1],b[1]);return w>1.5&&h>1.5&&w*h>20?{width_pt:w,height_pt:h,area_pt2:w*h}:null;};

/** Native measured bounds, not guessed font metrics. Text wholly contained
 * by a picture may be an annotation. Straddling picture edges and partially
 * intersecting content cards are hard errors and cannot be waived. */
export function geometryIssues(audit){
  const issues=[];
  for(const slide of audit.slides){
    const texts=slide.shapes.filter(s=>s.text?.trim());
    const add=(kind,s,details={},ambiguous=false)=>issues.push({id:`s${slide.slide}-${kind}-${s.id}-${details.other_shape_id??details.picture_id??details.card_id??0}`,slide:slide.slide,kind,shape_id:s.id,shape_name:s.name,ambiguous,...details});
    for(const s of texts){
      if(!s.text_bounds){add('missing_native_text_bounds',s);continue;}
      const r=rect(s,true);
      for(const pic of slide.shapes.filter(c=>c.type===13)){
        const pictureRect=rect(pic),x=intersect(r,pictureRect);
        if(x){const edge=outside(r,pictureRect);add(edge?'text_picture_edge_overlap':'text_picture_overlap',s,{picture_id:pic.id,...x},!edge);}
      }
      // Rotated shape geometry needs human/visual interpretation; report it
      // rather than misrepresenting the axis-aligned box as a known defect.
      if(Math.abs(s.rotation??0)%180>0.1){
        // Rotation cannot waive text outside the slide. The native text range
        // is axis aligned, so ownership of a rotated box remains ambiguous.
        const slideRect=[0,0,audit.width_pt,audit.height_pt];
        if(outside(r,slideRect))add('text_outside_slide',s,{overflow_pt:overflow(r,slideRect)});
        add('rotated_text_requires_review',s,{},true);continue;
      }
      for(const [kind,b] of [['text_outside_slide',[0,0,audit.width_pt,audit.height_pt]],['text_outside_own_shape',rect(s)]])if(outside(r,b))add(kind,s,{overflow_pt:overflow(r,b)});
      const cards=slide.shapes.filter(c=>c.id!==s.id&&c.type===1&&!c.text?.trim()&&!outside(rect(s),rect(c))).sort((a,b)=>a.width*a.height-b.width*b.height);
      if(cards.length&&outside(r,rect(cards[0])))add('text_outside_card',s,{card_id:cards[0].id,overflow_pt:overflow(r,rect(cards[0]))});
    }
    const measured=texts.filter(s=>s.text_bounds);
    for(let i=0;i<measured.length;i++)for(let j=i+1;j<measured.length;j++){const x=intersect(rect(measured[i],true),rect(measured[j],true));if(x)add('text_text_overlap',measured[i],{other_shape_id:measured[j].id,...x},true);}
    // A card background can cover another card without intersecting its text.
    // Include both separate background/text pairs and text-bearing autoshapes
    // (e.g. a flow diagram). Thin accents and complete containment are normal.
    const cards=slide.shapes.filter(c=>c.type===1&&Math.min(c.width,c.height)>6&&
      (c.text?.trim()||texts.some(t=>!outside(rect(t),rect(c)))));
    const pairs=[];
    for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++){
      const a=cards[i],b=cards[j],ra=rect(a),rb=rect(b);
      if(!outside(ra,rb)||!outside(rb,ra))continue;
      const x=intersect(ra,rb);if(x)pairs.push({a,b,x});
    }
    // A parent's overlap already represents an overlap with its nested colored
    // header. Keep independent card collisions, not duplicate header findings.
    const contains=(a,b)=>a.id!==b.id&&!outside(rect(b),rect(a));
    for(const p of pairs){
      const duplicate=pairs.some(q=>p!==q&&(
        (p.a.id===q.a.id&&contains(q.b,p.b))||(p.a.id===q.b.id&&contains(q.a,p.b))||
        (p.b.id===q.a.id&&contains(q.b,p.a))||(p.b.id===q.b.id&&contains(q.a,p.a))));
      if(!duplicate)add('partial_card_overlap',p.a,{other_shape_id:p.b.id,
        card_kinds:[p.a.text?.trim()?'text-bearing':'background',p.b.text?.trim()?'text-bearing':'background'],...p.x},false);
    }
  }
  return issues;
}

function ensurePptx(file){if(path.extname(file).toLowerCase()!=='.pptx'||!fs.statSync(file).isFile())throw new Error('Expected an existing regular .pptx file');return fs.realpathSync.native(file);}
function imageDimensions(bytes){const b=bytes;if(b.length<24||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('Native preview is not PNG');return {width:b.readUInt32BE(16),height:b.readUInt32BE(20)};}
async function nativeRender(snapshot,folder,sourceHash){
  if(process.platform!=='win32')throw Object.assign(new Error('Native PowerPoint COM rendering requires Windows. Use document_audit to discover an available renderer.'),{code:'NATIVE_POWERPOINT_RENDER_UNAVAILABLE'});
  await execFileAsync(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',externalResourcePath(fileURLToPath(new URL('./native-render.ps1',import.meta.url))),'-SnapshotPath',snapshot,'-OutputFolder',folder,'-ExpectedHash',sourceHash],{windowsHide:true,timeout:180000,maxBuffer:2*1024*1024,env:sanitizedChildEnv({},{includeUserDirs:true})});
  return readJSON(path.join(folder,'native.json'));
}

/** Serializes native Office jobs across processes. A dead owner can be
 * recovered; an active owner is never unlinked. No user PowerPoint is killed. */
async function withLock(dir,fn){
  fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'native.lock'),token=crypto.randomUUID(),deadline=Date.now()+200000;
  for(;;){
    try{const fd=fs.openSync(file,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid,token}));fs.closeSync(fd);break;}
    catch(error){if(error.code!=='EEXIST')throw error;let owner;try{owner=readJSON(file);}catch{};
      if(owner?.pid){let alive=true;try{process.kill(owner.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;}if(!alive){try{if(readJSON(file).token===owner.token)fs.unlinkSync(file);}catch{};continue;}}
      if(Date.now()>deadline)throw new Error('NATIVE_RENDER_BUSY');await pause(100);
    }
  }
  try{return await fn();}finally{try{if(readJSON(file).token===token)fs.unlinkSync(file);}catch{}}
}

export class PresentationGate{
  constructor(options={}){this.dir=path.resolve(options.stateDir??path.join(process.cwd(),'.presentation-quality'));this.render=options.render??nativeRender;this.flights=new Map();this.sessions=new Map();this.acceptances=new Map();this.processToken=crypto.randomUUID();}
  state(scope){if(!this.sessions.has(scope))this.sessions.set(scope,{audits:new Map(),views:new Map(),reviews:new Map(),paths:new Set()});return this.sessions.get(scope);}
  acceptanceKey(file,sessionId){let key;try{key=canonical(file);}catch{key=path.resolve(file).toLowerCase();}return `${sessionId}\n${key}`;}
  invalidateAcceptance(file,sessionId,reason){const r=this.acceptances.get(this.acceptanceKey(file,sessionId));if(r){r.invalidated=reason;r.invalidated_at=new Date().toISOString();}}
  async audit(file,scope='default',sessionId=scope){
    // An explicit audit starts a new visual cycle even when the content cache
    // is reusable. Do not let an older receipt rescue an unfinished re-review.
    this.invalidateAcceptance(file,sessionId,'explicit_audit_started');
    file=ensurePptx(file);const sourceHash=hash(file),key=sha(VERSION+sourceHash),folder=path.join(this.dir,'cache',key),manifest=path.join(folder,'audit.json');
    const current=this.state(scope),old=current.audits.get(canonical(file));
    if(old)for(const s of old.slides){current.views.delete(`${old.review_id??old.audit_id}:${s.slide}`);current.reviews.delete(`${old.review_id??old.audit_id}:${s.slide}`);}
    current.audits.delete(canonical(file));
    let cached=true;
    const load=()=>{const a=readJSON(manifest);if(a.source_sha256!==sourceHash||a.version!==VERSION)throw new Error('INVALID_CACHE');this.validateImages(a);return a;};
    let audit;try{audit=load();}catch{
      if(!this.flights.has(key))this.flights.set(key,withLock(this.dir,async()=>{
        try{return load();}catch{}
        cached=false;fs.mkdirSync(folder,{recursive:true});const snapshot=path.join(folder,`snapshot-${crypto.randomUUID()}.pptx`);fs.copyFileSync(file,snapshot);
        try{
          if(hash(snapshot)!==sourceHash)throw new Error('PPTX_CHANGED_DURING_SNAPSHOT');
          rejectExternalOoxmlRelationships(snapshot);
          const native=await this.render(snapshot,folder,sourceHash);
          if(native.engine!=='Microsoft PowerPoint'||native.source_sha256!==sourceHash||native.count!==native.slides?.length||native.count<1||native.slides.some((s,i)=>s.slide!==i+1))throw new Error('INCOMPLETE_NATIVE_AUDIT');
          const a={...native,version:VERSION,created_at:new Date().toISOString(),issues:geometryIssues(native)};
          a.slides=a.slides.map(s=>{const image=fs.realpathSync.native(s.image),bytes=fs.readFileSync(s.image);return {...s,image,image_sha256:sha(bytes),...imageDimensions(bytes)};});
          this.validateImages(a);fs.writeFileSync(manifest,JSON.stringify(a,null,2));return a;
        }finally{try{fs.unlinkSync(snapshot);}catch{}}
      }).finally(()=>this.flights.delete(key)));
      audit=await this.flights.get(key);
    }
    if(hash(file)!==sourceHash)throw new Error('PPTX_CHANGED_DURING_AUDIT');
    const bound={...audit,path:file,cache_hit:cached,audit_id:key,review_id:crypto.randomUUID()};this.state(scope).audits.set(canonical(file),bound);return this.publicAudit(bound);
  }
  validateImages(a){for(const s of a.slides){const bytes=fs.readFileSync(s.image);if(sha(bytes)!==s.image_sha256)throw new Error('PREVIEW_CHANGED');const d=imageDimensions(bytes);if(d.width<1600)throw new Error('PREVIEW_TOO_SMALL');}}
  publicAudit(a){return {path:a.path,pptx_sha256:a.source_sha256,audit_id:a.audit_id,review_id:a.review_id,engine:a.engine,count:a.count,cache_hit:a.cache_hit,geometry_passed:a.issues.length===0,issues:a.issues,slides:a.slides.map(s=>({slide:s.slide,path:s.image,sha256:s.image_sha256,width:s.width,height:s.height})),next:'This explicit audit started a fresh review cycle. Read EVERY individual preview with read_image, then presentation_review for EVERY slide, then presentation_accept. Contact sheets do not count. Model visual review is not independent human approval.'};}
  bound(file,scope){file=ensurePptx(file);const a=this.state(scope).audits.get(canonical(file));if(!a)throw new Error('PRESENTATION_AUDIT_REQUIRED');if(hash(file)!==a.source_sha256)throw new Error('PPTX_CHANGED_REAUDIT_REQUIRED');this.validateImages(a);return a;}
  recordView(scope,exec,result){
    if(!['read_image','document_preview'].includes(exec.name)||result?.isError)return [];
    const value=result?.value;
    // A text result or merely opening a UI preview is not visual model input.
    const hasImage=Boolean(value?.image?.attachmentId)||(result?.content??[]).some(c=>c.type==='image');
    if(!hasImage)return [];
    const raw=value?.path??exec.arguments?.file_path??exec.arguments?.path;if(typeof raw!=='string')return [];
    const file=path.resolve(exec.agent?.session?.header?.cwd??process.cwd(),raw);
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())return [];
    const viewedHash=hash(file),state=this.state(scope),recorded=[];
    for(const a of state.audits.values()){
      if(!fs.existsSync(a.path)||hash(a.path)!==a.source_sha256)continue;
      for(const s of a.slides){
        if(!fs.existsSync(s.image))continue;
        // Copied previews are allowed: exact bytes are authoritative, not a
        // Unicode-sensitive pathname. The native source image and PPTX must
        // remain unchanged, so a stale or altered copy cannot count.
        if(viewedHash===s.image_sha256&&hash(s.image)===s.image_sha256){const k=`${a.review_id??a.audit_id}:${s.slide}`;state.views.set(k,{at:new Date().toISOString(),call_id:exec.callId,tool:exec.name,image_sha256:s.image_sha256,viewed_path:file});recorded.push({audit_id:a.audit_id,slide:s.slide});}
      }
    }
    return recorded;
  }
  review(file,scope,{slide,verdict,observations,intentional_issue_ids=[]}){
    const a=this.bound(file,scope),state=this.state(scope),k=`${a.review_id??a.audit_id}:${slide}`;
    if(!Number.isInteger(slide)||slide<1||slide>a.count)throw new Error('INVALID_SLIDE');if(!state.views.has(k))throw new Error('INDIVIDUAL_SLIDE_NOT_VIEWED');
    if(!['pass','fail'].includes(verdict)||typeof observations!=='string'||observations.trim().length<12)throw new Error('EXPLICIT_PER_SLIDE_REVIEW_REQUIRED');
    const candidates=a.issues.filter(i=>i.slide===slide&&i.ambiguous).map(i=>i.id);
    if(!Array.isArray(intentional_issue_ids)||intentional_issue_ids.some(id=>!candidates.includes(id)))throw new Error('ONLY_AMBIGUOUS_OVERLAPS_CAN_BE_EXPLAINED');
    state.reviews.set(k,{slide,verdict,observations,intentional_issue_ids,at:new Date().toISOString(),reviewer:'model-with-tool-image-evidence'});return {recorded:true,slide,verdict,independent_human_approval:false};
  }
  status(file,scope){
    let a;try{a=this.bound(file,scope);}catch(e){return {passed:false,path:file,checks:[{code:e.message,passed:false}]};}
    const state=this.state(scope),views=[],reviews=[],unresolved=[];
    for(const s of a.slides){const k=`${a.review_id??a.audit_id}:${s.slide}`;if(!state.views.has(k))views.push(s.slide);const r=state.reviews.get(k);if(r?.verdict!=='pass')reviews.push(s.slide);}
    for(const i of a.issues){const r=state.reviews.get(`${a.review_id??a.audit_id}:${i.slide}`);if(!i.ambiguous||!r?.intentional_issue_ids.includes(i.id))unresolved.push(i);}
    const checks=[{code:'NATIVE_GEOMETRY',passed:unresolved.length===0,issues:unresolved},{code:'ALL_INDIVIDUAL_PREVIEWS_VIEWED',passed:views.length===0,missing_slides:views},{code:'ALL_SLIDES_REVIEWED_PASS',passed:reviews.length===0,missing_or_failed_slides:reviews}];
    return {passed:checks.every(c=>c.passed),path:a.path,pptx_sha256:a.source_sha256,audit_id:a.audit_id,checks,scope:'Native measured layout and model visual review; scientific validity and independent human acceptance NOT VERIFIED'};
  }
  accept(file,scope,sessionId=scope){
    const result=this.status(file,scope);
    if(result.passed){
      const state=this.state(scope),audit=this.bound(file,scope),prefix=`${audit.review_id??audit.audit_id}:`;
      const views=[...state.views].filter(([key])=>key.startsWith(prefix)),reviews=[...state.reviews].filter(([key])=>key.startsWith(prefix));
      result.receipt={...result,at:new Date().toISOString(),review_id:audit.review_id,reviewer:'model-with-tool-image-evidence',independent_human_approval:false,views,reviews};
      const target=path.join(this.dir,`accept-${sha(scope).slice(0,16)}-${result.audit_id}.json`);fs.writeFileSync(target,JSON.stringify(result.receipt,null,2));result.receipt_path=target;
      // Only successful accept() creates reusable evidence. Disk receipts are
      // never loaded here; a fresh process starts with an empty RAM index.
      this.acceptances.set(this.acceptanceKey(file,sessionId),structuredClone({sessionId,processToken:this.processToken,policyVersion:VERSION,audit,result,views,reviews}));
    }
    return result;
  }
  reusableStatus(file,sessionId){
    const record=this.acceptances.get(this.acceptanceKey(file,sessionId));
    if(!record)return {passed:false,status:'not_checked',path:file,checks:[{code:'PRESENTATION_AUDIT_REQUIRED',passed:false}],reason:'No successful acceptance in this process and session. Disk receipts and null lastCheck are not a pass.'};
    let reason=record.invalidated;
    try{
      if(!reason&&(record.processToken!==this.processToken||record.policyVersion!==VERSION||record.audit.version!==VERSION))reason='acceptance_policy_changed';
      let before;
      if(!reason){before=hash(ensurePptx(file));if(before!==record.audit.source_sha256)reason='pptx_changed';}
      if(!reason){this.validateImages(record.audit);if(hash(ensurePptx(file))!==before)reason='pptx_changed_during_validation';}
      if(!reason&&(record.views.length!==record.audit.count||record.reviews.length!==record.audit.count||record.reviews.some(([,r])=>r.verdict!=='pass')))reason='incomplete_acceptance_evidence';
    }catch(error){reason=error.message;}
    if(reason){record.invalidated=reason;return {passed:false,status:'stale',path:record.audit.path,pptx_sha256:record.audit.source_sha256,checks:[{code:'ACCEPTANCE_STALE',passed:false,reason}],reason};}
    return {...record.result,receipt:undefined,status:'accepted',evidence_source:'current_process_session_acceptance',accepted_at:record.result.receipt.at,review_id:record.audit.review_id};
  }
  statusOrAcceptance(file,scope,sessionId){
    let key;try{key=canonical(file);}catch{}
    // A current explicit review always takes precedence over a prior receipt.
    if(key&&this.state(scope).audits.has(key))return {...this.status(file,scope),status:'current_review'};
    return this.reusableStatus(file,sessionId);
  }
  acceptanceStatus(sessionId){
    const records=[...this.acceptances.values()].filter(r=>r.sessionId===sessionId);
    const artifacts=records.map(r=>this.reusableStatus(r.audit.path,sessionId));
    return {status:artifacts.length?artifacts.every(r=>r.passed)?'accepted':'stale':'not_checked',artifacts,scope:'Same process and session only; hashes revalidated now. This is model visual acceptance, not scientific or human approval.'};
  }
}

function scan(root,out=new Map(),depth=0){if(depth>8)return out;let entries;try{entries=fs.readdirSync(root,{withFileTypes:true});}catch{return out;}for(const item of entries){if(item.isSymbolicLink())continue;const file=path.join(root,item.name);if(item.isDirectory()){if(!/^(?:node_modules|\.git|\.venv|cache|\.presentation-quality)$/i.test(item.name))scan(file,out,depth+1);}else if(item.isFile()&&/\.pptx$/i.test(item.name)){try{const s=fs.statSync(file);out.set(file,`${s.size}:${s.mtimeMs}`);}catch{}}}return out;}

function presentationTask(agent){
  for(let i=(agent?.session?.seq??0)-1;i>=0;i--){
    const e=agent.session.eventAt?.(i);if(e?.type!=='user/message'||e.data?.source?.kind!=='user')continue;
    const text=(e.data.content??[]).filter(x=>x.type==='text').map(x=>x.text??'').join('\n');
    if(/\.pptx\b|powerpoint|презентац|слайд|slide\s*deck|presentation/iu.test(text))return true;
    if(!/^(?:дальше|продолжай|продолжи|повтори|ещ[ёе]\s+раз|continue|again|retry)[.!?\s]*$/iu.test(text.trim()))return false;
  }
  return false;
}

function statusOnlyUserRequest(agent){
  let text='';
  for(let i=(agent.session.seq??0)-1;i>=0;i--){const e=agent.session.eventAt?.(i);if(e?.type==='user/message'&&e.data?.source?.kind==='user'){text=(e.data.content??[]).filter(c=>c.type==='text').map(c=>c.text??'').join('\n');break;}}
  return isStrictStatusRequest(text);
}
function latestAssistantText(agent){
  let text='';
  for(let i=(agent.session.seq??0)-1;i>=0;i--){const e=agent.session.eventAt?.(i);if(e?.type==='user/message'&&e.data?.source?.kind==='user')break;if(e?.type==='assistant/message'){text=(e.data.message?.content??[]).filter(c=>c.type==='text').map(c=>c.text??'').join('\n');break;}}
  return text;
}
function contextFileReference(agent){
  for(let i=(agent.session.seq??0)-1;i>=0;i--){const e=agent.session.eventAt?.(i);if(e?.type!=='assistant/message')continue;
    const paths=deliveredPptxPaths({session:{seq:1,eventAt:()=>e}});
    if(paths.length)return path.basename(paths[0]).replace(/[\r\n]/g,'');
  }
  return 'не указан';
}
const normalizedStatus=text=>text.replace(/\r\n/g,'\n').trim();

/** Final answer paths are evidence of attempted delivery even when the agent
 * skipped both the public contract and all creation/audit tools. Only examine
 * the latest assistant message within this user request, not old chat history. */
export function deliveredPptxPaths(agent){
  const session=agent?.session;let text='';
  for(let i=(session?.seq??0)-1;i>=0;i--){
    const entry=session.eventAt?.(i);
    if(entry?.type==='user/message'&&entry.data?.source?.kind==='user')break;
    if(entry?.type==='assistant/message'){
      const content=entry.data?.message?.content??entry.data?.content??[];
      text=content.filter(c=>c.type==='text').map(c=>c.text??'').join('\n');break;
    }
  }
  const found=new Set(),pathSpans=[];
  const recordSpan=m=>pathSpans.push([m.index,m.index+m[0].length]);
  const overlapsPathSpan=(start,end)=>pathSpans.some(([left,right])=>start<right&&end>left);
  const add=raw=>{let p=raw.trim().replace(/^<|>$/g,'');try{p=decodeURIComponent(p);}catch{};if(p.startsWith('file:///'))p=p.slice(8);if(p.startsWith('/')&&/^[A-Za-z]:[\\/]/.test(p.slice(1)))p=p.slice(1);if(!/^https?:\/\//i.test(p)&&/\.pptx$/i.test(p))found.add(p);};
  const readonlyMention=(start,end)=>{
    const before=text.slice(Math.max(0,start-100),start),after=text.slice(end,end+100);
    return /(?:^|[\s(])(?:оригинал|исходник|исходн(?:ый|ая|ое)(?:\s+(?:файл|презентация|документ))?|original(?:\s+file)?|source(?:\s+file)?)\s*(?:[:—–-]\s*)?[`"'(]?\s*$/iu.test(before)&&
      /^\s*[`"'”»)]?\s*(?:[,;:—–-]\s*)?(?:не\s+(?:изменял(?:ся|ась|ось)|измен[её]н(?:а|о|ы)?|менял(?:ся|ась|ось)|трогал(?:ся|ась|ось)?)|остал(?:ся|ась|ось)\s+без\s+изменений|без\s+изменений|unchanged|unmodified|(?:was\s+)?not\s+(?:changed|modified|edited))/iu.test(after);
  };
  const diagnosticMention=(start,end)=>{
    const before=text.slice(Math.max(0,start-120),start),after=text.slice(end,end+180);
    // A missing artifact alone still fails. Exclude only an explicitly negated
    // diagnostic reference: "nonexistent X — known false/parser reference".
    // Both qualifiers must adjoin this occurrence, not another output nearby.
    return /(?:^|[\s(])(?:несуществующ(?:ий|ая|ее|ие|его|ую)|missing|nonexistent)\s+(?:(?:корневой|файл|путь|root|file|path)\s+){0,2}[`"'(]?\s*$/iu.test(before)&&
      /^\s*[`"'”»)]?\s*[—–:-]\s*(?:известн[а-яё]*\s+|known\s+)?(?:ложн[а-яё]*\s+ссылк[а-яё]*|ошибка\s+(?:распознавания|парсера)|(?:false|phantom)\s+reference|parser\s+(?:error|false\s+positive))/iu.test(after);
  };
  const nonDeliveryMention=(start,end)=>readonlyMention(start,end)||diagnosticMention(start,end);
  // Explicit local links always claim an accessible artifact, even if prose
  // calls it a read-only source. Skip source mentions only for non-link paths.
  for(const m of text.matchAll(/\[[^\]\r\n]*\]\(<?([^\r\n]*?\.pptx)>?\)/gi)){recordSpan(m);add(m[1]);}
  for(const m of text.matchAll(/`([^`\r\n]*?\.pptx)`/gi)){if(overlapsPathSpan(m.index,m.index+m[0].length))continue;recordSpan(m);if(!nonDeliveryMention(m.index,m.index+m[0].length))add(m[1]);}
  for(const m of text.matchAll(/(?:[A-Za-z]:[\\/]|\\\\)[^\r\n<>"|`]*?\.pptx/gi)){if(overlapsPathSpan(m.index,m.index+m[0].length))continue;recordSpan(m);if(!nonDeliveryMention(m.index,m.index+m[0].length))add(m[0]);}
  // A bare relative filename is also a delivery claim ("Saved result.pptx").
  // Avoid extracting filename suffixes from already parsed paths or URLs.
  for(const m of text.matchAll(/(?:^|[\s(])([\p{L}\p{N}_.-]+(?:[\\/][\p{L}\p{N}_.-]+)*\.pptx)(?=$|[\s),;.!])/giu)){
    const start=m.index+m[0].length-m[1].length,end=m.index+m[0].length;
    if(!overlapsPathSpan(start,end)&&!nonDeliveryMention(m.index,end))add(m[1]);
  }
  return [...found];
}

/** Adds tools and successful-view telemetry, but no stop handler. The owning
 * quality plugin merges completionCheck with its existing contract checks. */
export function installPresentationGate(ctx,options={}){
  const service=new PresentationGate({stateDir:path.join(options.stateDir??process.cwd(),'presentation'),render:options.render});
  const states=new Map();
  const pendingConclusions=new WeakMap();
  const scope=agent=>`${agent?.session?.id??'unknown'}:${options.stateFor?.(agent)?.requestId??'initial'}`;
  const sessionId=agent=>String(agent?.session?.id??'unknown');
  const event=(name,agent,data)=>options.event?.(name,agent,data);
  const register=(name,description,parameters,fn)=>ctx.tools.register({name,description,parameters,timeoutMs:240000,output:{schema:schema({text:{type:'string'}}),render:(_a,v)=>[{type:'text',text:v.text}]},async execute(args,exec){
    if(!args||typeof args!=='object'||Object.keys(args).some(k=>!Object.hasOwn(parameters.properties,k)))throw new Error('Invalid tool arguments');
    for(const [key,item] of Object.entries(parameters.properties)){const value=args[key];if(item.type==='integer'?!Number.isInteger(value):item.type==='array'?!Array.isArray(value):typeof value!==item.type)throw new Error('Missing or invalid argument: '+key);}
    return {text:JSON.stringify(await fn(args,exec))};
  }});
  const resolve=(file,agent)=>path.resolve(agent.session.header.cwd,file);
  const resolveBounded=(file,agent)=>assertPathWithinRoots(resolve(file,agent),[agent.session.header.cwd],{allowSymlinks:false,denySensitiveFiles:true});
  function tracking(agent){const key=scope(agent);if(!states.has(key))states.set(key,{baseline:options.scanPolicy==='task'&&!presentationTask(agent)?null:scan(agent.session.header.cwd),paths:new Set(),external:new Map(),otherToolAttempt:false,artifactWork:false,runtimeCalls:0,runtimeDelivered:0,runtimeStatus:null,runtimeReady:false,fileReference:null});return states.get(key);}
  const statusAnswer=s=>`Runtime: ${s.runtimeReady?'ready':['pending','checking'].includes(s.runtimeReadiness)?'pending':'not_ready'}\nAcceptance: ${s.runtimeStatus??'not_checked'}\nФайл: ${s.fileReference??'не указан'}`;
  function noteRuntimeObservation(agent,value){const s=tracking(agent);s.runtimeCalls++;s.runtimeStatus=value?.artifactAcceptance?.status??null;s.runtimeReady=value?.runtime?.readiness?.ready===true;s.runtimeReadiness=value?.runtime?.readiness?.status;s.fileReference=contextFileReference(agent);return statusOnlyUserRequest(agent)?statusAnswer(s):undefined;}
  function singleRuntimeBatch(exec){
    if(exec.parent!==undefined)return false;
    for(let i=(exec.agent?.session?.seq??0)-1;i>=0;i--){const e=exec.agent.session.eventAt?.(i);
      if(e?.type==='user/message'&&e.data?.source?.kind==='user')return false;
      if(e?.type==='assistant/message'){const content=e.data.message?.content??[],calls=content.filter(c=>c.type==='tool-call');return !content.some(c=>c.type==='text'&&c.text?.trim())&&calls.length===1&&calls[0].name==='quality_runtime'&&calls[0].id===exec.callId;}
    }
    return false;
  }
  async function tryConcludeStatus(exec){
    const agent=exec.agent,s=tracking(agent);
    if(!statusOnlyUserRequest(agent)||options.stateFor?.(agent)?.contract||s.otherToolAttempt||s.artifactWork||s.paths.size||s.runtimeCalls!==1||typeof exec.concludeTurn!=='function'||!singleRuntimeBatch(exec))return false;
    // A terminal tool result is hidden inside the completed process in the UI.
    // Publish a durable native status reply before ending the turn; no model
    // text is invented, and unavailable/failed/mismatched publication cannot pass.
    const answer=statusAnswer(s);
    if(!await options.publishStatusCommand?.(exec,answer))return false;
    const pending={scope:scope(agent),answer};pendingConclusions.set(exec,pending);
    try{exec.concludeTurn();return true;}catch(error){pendingConclusions.delete(exec);throw error;}
  }
  function statusCommandText(agent,value){return statusAnswer({runtimeReady:value?.runtime?.readiness?.ready===true,runtimeReadiness:value?.runtime?.readiness?.status,runtimeStatus:value?.artifactAcceptance?.status??'not_checked',fileReference:contextFileReference(agent)});}
  function trackPaths(agent,paths){const s=tracking(agent);for(const p of paths)if(typeof p==='string'&&/\.pptx$/i.test(p))s.paths.add(resolve(p,agent));}
  register('presentation_audit','Start a fresh visual review cycle and read-only native render. Invalidates earlier acceptance for this path. Use quality_runtime for status only. Reading an input does not declare it as an output.',schema({path:{type:'string'}}),async(args,exec)=>{tracking(exec.agent).artifactWork=true;const a=await service.audit(resolveBounded(args.path,exec.agent),scope(exec.agent),sessionId(exec.agent));event('presentation_audit',exec.agent,a);return a;});
  register('presentation_review','Record one slide visual verdict AFTER reading its individual native PNG. Never claim human approval. Explain any intentional overlap by exact issue IDs.',schema({path:{type:'string'},slide:{type:'integer'},verdict:{type:'string',enum:['pass','fail']},observations:{type:'string'},intentional_issue_ids:{type:'array',items:{type:'string'}}}),async(args,exec)=>{tracking(exec.agent).artifactWork=true;return service.review(resolveBounded(args.path,exec.agent),scope(exec.agent),args);});
  register('presentation_accept','Check current PPTX hash, native geometry, successful individual-preview view telemetry and every slide verdict. Does not certify scientific accuracy.',schema({path:{type:'string'}}),async(args,exec)=>{tracking(exec.agent).artifactWork=true;const r=service.accept(resolveBounded(args.path,exec.agent),scope(exec.agent),sessionId(exec.agent));if(r.passed)trackPaths(exec.agent,[args.path]);event('presentation_accept',exec.agent,r);return r;});
  ctx.systemPrompt.section({name:'ghostmetal:presentation-quality',order:90,interpolate:false,text:'Every PPTX deliverable requires presentation_audit(path), read_image on EVERY individual native slide preview at full available resolution, presentation_review for each slide, and presentation_accept. A contact sheet is navigation only. Inspect text clipping, overlap, contrast, labels, legibility, arrows, alignment and scientific content; native geometry alone is insufficient. A view is counted only by successful image-tool telemetry. Any PPTX edit invalidates its prior audit/reviews. Do not call a presentation ready if acceptance fails. Scientific evidence and independent human approval remain separate checks. Use the approved runtime, not guessed package installations.'});
  ctx.on('tools/pre-execute',async(exec,next)=>{const s=tracking(exec.agent),command=exec.arguments?.command??'';
    // Activate filesystem tracking before a presentation-related tool can write.
    // Contract paths and delivered links are checked independently at completion.
    if(s.baseline===null&&(/\.pptx\b/i.test(command)||/\.pptx$/i.test(exec.arguments?.path??exec.arguments?.file_path??'')||exec.name.startsWith('presentation_')))s.baseline=scan(exec.agent.session.header.cwd);
    if(exec.name!=='quality_runtime')s.otherToolAttempt=true;for(const m of command.matchAll(/['"]([^'"\r\n]+\.pptx)['"]/gi)){const p=resolve(m[1],exec.agent);if(!s.external.has(p))s.external.set(p,fs.existsSync(p)?hash(p):null);}return next();});
  ctx.on('tools/result',(exec,result)=>{
    if(exec.name==='quality_runtime'&&!result?.isError){
      try{const raw=result.value?.text??(result.content??[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');const value=JSON.parse(raw);const s=tracking(exec.agent);if(value?.artifactAcceptance?.status===s.runtimeStatus)s.runtimeDelivered++;
        const pending=pendingConclusions.get(exec);
        if(pending&&pending.scope===scope(exec.agent)&&result.concludesTurn===true&&value.statusOnlyConcluding===true&&value.statusOnlyAnswer===pending.answer)s.terminalStatusReply=pending.answer;
      }catch{}
    }
    pendingConclusions.delete(exec);
    if(result?.isError)return;
    const seen=service.recordView(scope(exec.agent),exec,result);if(seen.length)event('presentation_image_view',exec.agent,{callId:exec.callId,tool:exec.name,slides:seen});
    if(['write','edit','str_replace_editor'].includes(exec.name)){const p=exec.arguments?.file_path??exec.arguments?.path;if(p&&/\.pptx$/i.test(p))trackPaths(exec.agent,[p]);}
  });
  async function checkPaths(agent,paths){const reports=[...new Set(paths.filter(p=>typeof p==='string'&&/\.pptx$/i.test(p)).map(p=>resolve(p,agent)))].map(p=>service.statusOrAcceptance(p,scope(agent),sessionId(agent)));return {passed:reports.every(r=>r.passed),checks:reports.flatMap(r=>r.checks.map(c=>({...c,path:r.path,...(!c.passed?{action:'Run presentation_audit(path), read_image on every individual returned PNG, presentation_review on each slide, then presentation_accept. Fix native geometry errors first; re-audit after changes.'}:{})}))),presentations:reports};}
  async function completionCheck(agent){
    const s=tracking(agent);
    if(statusOnlyUserRequest(agent)&&!options.stateFor?.(agent)?.contract&&!s.otherToolAttempt&&!s.artifactWork&&!s.paths.size){
      const expected=statusAnswer(s),valid=s.runtimeCalls===1&&s.runtimeDelivered===1&&(s.terminalStatusReply===expected||normalizedStatus(latestAssistantText(agent))===expected);
      const checks=valid?[]:[{code:'STATUS_REPLY_FORMAT_REQUIRED',passed:false,expected_answer:expected,runtime_calls:s.runtimeCalls,runtime_results:s.runtimeDelivered,action:s.runtimeCalls===0?'Call quality_runtime once, then return its statusOnlyAnswer exactly. Do not audit or modify artifacts.':'Return the expected three lines exactly, with no added prose or tool calls. Do not start presentation QA.'}];
      const result={passed:valid,status:valid?'status_only_observation':'status_reply_format_required',artifact_status:s.runtimeStatus??'not_checked',checks,presentations:[],scope:'Read-only status protocol only; no artifact acceptance is granted. Wrong reply formatting never becomes artifact QA.'};
      event('status_only_observation',agent,result);return result;
    }
    if(s.baseline!==null){const current=scan(agent.session.header.cwd);for(const [file,stamp]of current)if(s.baseline.get(file)!==stamp)s.paths.add(file);}
    for(const [file,before]of s.external)if(fs.existsSync(file)&&hash(file)!==before)s.paths.add(file);
    for(const output of options.stateFor?.(agent)?.contract?.outputs??[])if(output.path)trackPaths(agent,[output.path]);
    // The latest final text is re-evaluated, never accumulated as a mutation.
    // A corrected later final must be able to withdraw a mistyped path.
    return checkPaths(agent,[...s.paths,...deliveredPptxPaths(agent)]);
  }
  return {service,completionCheck,checkPaths,trackPaths,noteRuntimeObservation,tryConcludeStatus,statusCommandText,acceptanceStatus:agent=>service.acceptanceStatus(sessionId(agent))};
}
