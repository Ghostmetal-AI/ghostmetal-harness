import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createResearchService,deriveVerdict} from './index.mjs';
import {parseAssessment,runChannels} from './channels.mjs';
import {collectSources,extractPmcParagraphs,mergeSources,normalizeDoi} from './sources.mjs';
import {fingerprintArtifact} from './store.mjs';
const source={id:'doi:10.1234/example',doi:'10.1234/example',pmid:'123',title:'A real fixture',abstract:'The treatment reduced the measured concentration under controlled conditions.',primaryCandidate:true,readScope:'abstract',metadataProviders:['Europe PMC'],publicationTypes:['Journal Article']};
const assessment={verdict:'supports',reasoning:'Scoped to supplied abstract',evidence:[{sourceId:source.id,relation:'supports',primary:true,quote:source.abstract,locator:'abstract'}],limitations:[]};
const channel=family=>({family,status:'ok',assessment});
const fixture=()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gm-research-test-'));
  const modelConfigPath=path.join(root,'models.json');
  fs.writeFileSync(modelConfigPath,JSON.stringify({consensus_sets:{verify_claim:{openrouter_models:['openai/test','google/test'],deepseek_via_own_mcp:true}}}));
  const cfg={workspaceRoot:root,stateDir:path.join(root,'state'),modelConfigPath,harnessRoot:root,collectSources:async()=>({sources:[source],searches:[],errors:[]}),deepseekCall:async()=>({status:'ok',family:'deepseek',text:JSON.stringify(assessment)}),openrouterCall:async(model)=>({status:'ok',family:model.split('/')[0],text:JSON.stringify(assessment)})};
  return {root,cfg,clean:()=>fs.rmSync(root,{recursive:true,force:true})};
};
test('three-family positive verdict requires the same primary evidence',()=>{
  assert.equal(deriveVerdict(['deepseek','openai','google'].map(channel),[source]).label,'verified');
  assert.equal(deriveVerdict(['deepseek','openai'].map(channel),[source]).label,'unverifiable');
  assert.equal(deriveVerdict(['deepseek','openai','google'].map(channel),[{...source,primaryCandidate:false}]).label,'unverifiable');
});
test('a model confidence statement without a checked quote cannot verify',()=>{
  const parsed=parseAssessment(JSON.stringify({...assessment,evidence:[{...assessment.evidence[0],quote:'This was invented.'}]}),[source]);
  assert.equal(parsed.evidence.length,0);
  assert.equal(deriveVerdict(['deepseek','openai','google'].map(f=>({...channel(f),assessment:parsed})),[source]).label,'unverifiable');
});
test('unknown source identifiers and reviews are rejected as primary support',()=>{
  assert.equal(parseAssessment(JSON.stringify({...assessment,evidence:[{...assessment.evidence[0],sourceId:'fake'}]}),[source]).evidence.length,0);
  assert.equal(parseAssessment(JSON.stringify(assessment),[{...source,primaryCandidate:false}]).evidence[0].primary,false);
});
test('contradictory directly quoted evidence remains disputed',()=>{
  const c=channel('google');c.assessment={...assessment,verdict:'contradicts',evidence:[{...assessment.evidence[0],relation:'contradicts'}]};
  assert.equal(deriveVerdict([channel('deepseek'),channel('openai'),c],[source]).label,'disputed');
});
test('independent adapters start together and one failure does not reject the batch',async()=>{
  const starts=[];let release;const barrier=new Promise(r=>release=r);
  const call=async family=>{starts.push(family);if(starts.length===3)release();await barrier;return {status:'ok',family,text:JSON.stringify(assessment)};};
  const result=await runChannels('claim',[source],{openrouterModels:['openai/test','google/test']},{deepseekCall:()=>call('deepseek'),openrouterCall:model=>call(model.split('/')[0])});
  assert.equal(result.length,3);assert.deepEqual(starts,['deepseek','openai','google']);
  const failed=await runChannels('claim',[source],{openrouterModels:['openai/test','google/test']},{deepseekCall:async()=>{throw Error('not stored');},openrouterCall:async model=>({status:'ok',family:model.split('/')[0],text:JSON.stringify(assessment)})});
  assert.equal(failed[0].status,'failed');assert.equal(failed[1].status,'ok');
});
test('manual records cannot set verified and are persisted with version fingerprint',async()=>{
  const f=fixture();let service=createResearchService(f.cfg);
  try{
    const file=path.join(f.root,'draft.txt');fs.writeFileSync(file,'v1');
    const saved=await service.recordEvidence({claim:'Fixture result',label:'verified',artifactPath:file,locator:'p. 2'});
    assert.equal(saved.label,'unverifiable');assert.equal(saved.artifact.sha256.length,64);
    assert.equal(service.status().sourceCount,1);
    service.close();service=createResearchService(f.cfg);
    const found=service.searchEvidence({query:'Fixture'});
    assert.equal(found.length,1);assert.equal(found[0].artifactLocator,'p. 2');
    fs.writeFileSync(file,'v2');assert.notEqual(fingerprintArtifact(file,[f.root]).sha256,saved.artifact.sha256);
  } finally{service.close();f.clean();}
});
test('artifact paths cannot escape the configured project',()=>{
  const f=fixture(),other=fs.mkdtempSync(path.join(os.tmpdir(),'gm-outside-'));
  try{fs.writeFileSync(path.join(other,'x'),'x');assert.throws(()=>fingerprintArtifact(path.join(other,'x'),[f.root]),/outside/);}
  finally{fs.rmSync(other,{recursive:true,force:true});f.clean();}
});
test('verified runs persist source links and partial channel failures as unverified',async()=>{
  const f=fixture();const service=createResearchService(f.cfg);
  try{
    const r=await service.verify({claim:'The measured concentration fell.'});
    assert.equal(r.label,'verified');assert.equal(service.status().sourceCount,1);
    f.cfg.openrouterCall=async model=>model.startsWith('google/')?{status:'failed',family:'google',error:'HTTP 503'}:{status:'ok',family:'openai',text:JSON.stringify(assessment)};
    const partial=await service.verify({claim:'The second concentration fell.'});
    assert.equal(partial.label,'unverifiable');assert.equal(partial.channels.length,3);assert.equal(service.status().recordCount,2);
  }finally{service.close();f.clean();}
});
test('DOI normalization and provider merge preserve PMID, abstract, and provenance',()=>{
  assert.equal(normalizeDoi('https://doi.org/10.1234/ABC'),'10.1234/abc');
  const merged=mergeSources([{...source,pmid:'',abstract:'',metadataProviders:['Crossref']},source]);
  assert.equal(merged.length,1);assert.equal(merged[0].pmid,'123');assert.equal(merged[0].abstract,source.abstract);
  assert.deepEqual(merged[0].metadataProviders,['Crossref','Europe PMC']);
});
test('conflicting registry titles are visible and cannot get a verified label',()=>{
  const merged=mergeSources([source,{...source,title:'A completely different paper',metadataProviders:['Crossref']}]);
  assert.equal(merged[0].metadataStatus,'conflict');
  assert.equal(deriveVerdict(['deepseek','openai','google'].map(channel),merged).label,'unverifiable');
});
test('full text extraction returns exact original paragraph locators, excludes references',()=>{
  const paragraph='The treatment reduced the measured concentration under controlled conditions. Measurements were repeated using an independent experimental control.';
  const result=extractPmcParagraphs('<article><body><sec><p>'+paragraph+'</p></sec></body><back><ref-list><p>Do not use this reference text.</p></ref-list></back></article>','treatment');
  assert.equal(result.length,1);assert.equal(result[0].paragraph,1);assert.equal(result[0].text,paragraph);
  const full={...source,excerpts:[{locator:'PMC123: full text paragraph 1',text:paragraph}]};
  const parsed=parseAssessment(JSON.stringify({...assessment,evidence:[{...assessment.evidence[0],locator:full.excerpts[0].locator}]}),[full]);
  assert.equal(parsed.evidence[0].locator,full.excerpts[0].locator);
});
test('source API failure and unavailable full text are contained in structured results',async()=>{
  const unavailable=await collectSources({citations:[{doi:source.doi}],readFullText:true},{fetchImpl:async()=>({ok:false,status:503})});
  assert.equal(unavailable.sources.length,0);assert.equal(unavailable.errors.length,2);
  const api={resultList:{result:[{source:'MED',id:'123',title:source.title,pmcid:'PMC123',abstractText:source.abstract,pubTypeList:{pubType:['Journal Article']}}]}};
  const result=await collectSources({query:'fixture'},{fetchImpl:async url=>url.endsWith('/fullTextXML')?{ok:false,status:404}:{ok:true,text:async()=>JSON.stringify(api)}});
  assert.equal(result.sources.length,1);assert.equal(result.sources[0].fullTextStatus,'unavailable');assert.equal(result.sources[0].readScope,'abstract');
});
test('empty allowedRoots falls back to workspaceRoot for artifact fingerprinting',async()=>{
  const f=fixture();const service=createResearchService({...f.cfg,allowedRoots:[]});
  try{
    const file=path.join(f.root,'report.txt');fs.writeFileSync(file,'v1');
    const saved=await service.recordEvidence({claim:'Empty roots fallback',artifactPath:file});
    assert.equal(saved.artifact.sha256.length,64);
  }finally{service.close();f.clean();}
});
test('trivial short quotes are rejected by parseAssessment',()=>{
  const parsed=parseAssessment(JSON.stringify({...assessment,evidence:[{...assessment.evidence[0],quote:'a'}]}),[source]);
  assert.equal(parsed.evidence.length,0);
  assert.equal(deriveVerdict(['deepseek','openai','google'].map(f=>({...channel(f),assessment:parsed})),[source]).label,'unverifiable');
});
