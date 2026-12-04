import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
// Child URLs include their revision so a live plugin update also updates its adapters.
const fresh = relative => { const url = new URL(relative, import.meta.url); url.searchParams.set('v', String(fs.statSync(url).mtimeMs)); return import(url.href); };
const [{collectSources}, {resolveResearchConfig,runChannels}, {EvidenceStore,fingerprintArtifact}] = await Promise.all([
  fresh('./sources.mjs'), fresh('./channels.mjs'), fresh('./store.mjs'),
]);
export function deriveVerdict(channels,sources) {
  const ok=channels.filter(c=>c.status==='ok');
  if(ok.some(c=>c.assessment.verdict==='contradicts' && c.assessment.evidence.some(e=>e.relation==='contradicts')))
    return {label:'disputed',reason:'A reviewer found contradictory evidence; inspect the scope and source.'};
  const families=new Set(ok.map(c=>c.family));
  if(!['deepseek','openai','google'].every(f=>families.has(f)))return {label:'unverifiable',reason:'At least one required independent model family did not produce a valid assessment.'};
  if(ok.some(c=>c.assessment.verdict!=='supports'))return {label:'unverifiable',reason:'The required reviewers did not all find sufficient support in the supplied primary material.'};
  const shared=sources.filter(s=>s.primaryCandidate && s.abstract && !s.metadataConflicts?.length && ok.every(c=>c.assessment.evidence.some(e=>e.sourceId===s.id && e.primary && e.relation==='supports')));
  if(!shared.length)return {label:'unverifiable',reason:'No shared, directly quoted primary source supports the claim across all three independent reviewers.'};
  return {label:'verified',reason:'Three independent model families found support in the same checked primary text; the conclusion is limited to the supplied passages and claim scope.'};
}
export function createResearchService(config={}) {
  const harnessRoot=config.harnessRoot || path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
  const workspaceRoot=config.workspaceRoot;
  if(!workspaceRoot)throw new Error('Research service requires workspaceRoot');
  const scope=fs.realpathSync(workspaceRoot);
  const stateDir=config.stateDir || config.dataDir || path.join(harnessRoot,'home-gm','workbench');
  const store=new EvidenceStore(config.databasePath || path.join(stateDir,'evidence.sqlite'),scope);
  let lastRun=null,active=0;
  return {
    async verify(input={}) {
      const claim=String(input.claim || '').trim();
      if(!claim || claim.length>12000)throw new Error('Provide one claim of 1-12000 characters');
      if(input.tier==='light')throw new Error('Use the own DeepSeek MCP directly for Light requests; this tool runs the three-family substantive verification protocol');
      if(active>=2)throw new Error('Two verification tasks are already running; wait for them before submitting another');
      const runtime=resolveResearchConfig(config);
      const allowedRoots=Array.isArray(config.allowedRoots) && config.allowedRoots.length ? config.allowedRoots : [workspaceRoot];
      const artifact=fingerprintArtifact(input.artifactPath,allowedRoots);
      const startedAt=new Date().toISOString();active++;
      try {
        // Model decisions depend on the retrieved source text. Independent source requests are batched inside collectSources; all three reviews are then batched.
        const sourceResult=await (config.collectSources || collectSources)({query:input.query || claim,citations:input.citations || [],maxSources:input.maxSources || 5,readFullText:input.readFullText!==false},{fetchImpl:config.fetchImpl,timeoutMs:config.sourceTimeoutMs || 30000});
        const channels=await runChannels(claim,sourceResult.sources,runtime,{...config,harnessRoot});
        const verdict=deriveVerdict(channels,sourceResult.sources);
        const record=store.record({claim,...verdict,scopeLimit:'Only the listed abstracts and any selected full-text paragraphs were read; PDF pages, tables, figures and supplements were not independently verified.',tier:input.tier || 'substantive',
          sources:sourceResult.sources,searches:sourceResult.searches,sourceErrors:sourceResult.errors,channels,
          artifact,artifactLocator:input.locator ? String(input.locator).slice(0,500) : null,startedAt,completedAt:new Date().toISOString(),modelConfigPath:runtime.modelConfigPath},
          {kind:'three-family-verification',trusted:true});
        lastRun={id:record.id,label:record.label,at:record.completedAt,channelStatus:channels.map(c=>({family:c.family,status:c.status}))};
        return record;
      } finally {active--;}
    },
    async recordEvidence(input={}) {
      // A manually recorded item is provenance, not an automatically verified scientific result.
      const allowedRoots=Array.isArray(config.allowedRoots) && config.allowedRoots.length ? config.allowedRoots : [workspaceRoot];
      const artifact=fingerprintArtifact(input.artifactPath,allowedRoots);
      const sourceResult=await (config.collectSources || collectSources)({query:input.query,citations:input.citations || [],maxSources:input.maxSources || 5},{fetchImpl:config.fetchImpl,timeoutMs:config.sourceTimeoutMs || 30000});
      return store.record({claim:String(input.claim || '').trim(),sources:sourceResult.sources,searches:sourceResult.searches,sourceErrors:sourceResult.errors,artifact,artifactLocator:input.locator ? String(input.locator).slice(0,500) : null,note:String(input.note || '').slice(0,4000),scopeLimit:'Manual evidence link; source metadata was checked but the claim was not independently verified.'});
    },
    searchEvidence(input={}) {return store.search(typeof input==='string'?input:input.query || '',input.limit || 10);},
    status() {
      let runtime,error;
      try{runtime=resolveResearchConfig(config);}catch(e){error=e.message;}
      return {...store.status(),active,lastRun,configured:!!runtime,configurationError:error,
        models:runtime?['DeepSeek own MCP',...runtime.openrouterModels]:[],modelConfigPath:runtime?.modelConfigPath,
        deepseekMcpAvailable:runtime?fs.existsSync(runtime.deepseekLauncherPath):false,
        verificationLimit:'Limited to explicitly supplied primary passages; three-family agreement is not a substitute for primary-source evidence or a full paper review.'};
    },
    close(){store.close();}
  };
}
