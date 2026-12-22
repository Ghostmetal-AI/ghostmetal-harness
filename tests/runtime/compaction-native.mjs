import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {BASELINE_COMPACTION,PUBLIC_COMPACTION} from '../../scripts/runtime/gm-defaults.mjs';

export async function checkCompaction(runtimeRoot){
  const require=createRequire(path.join(path.resolve(runtimeRoot),'package.json'));
  const load=name=>import(pathToFileURL(require.resolve(name)).href);
  const [{Context},{BasicCompactionEngine},{Session}]=await Promise.all([
    '@deepseek-ai/cordis','@deepseek-ai/dsh-compaction-basic','@deepseek-ai/dsh-session'].map(load));
  const ctx=new Context();let contextWindow=128000,output=8192,tokens=0;
  ctx.provide('llm',{resolveModelInfo:async()=>({context:{contextWindow},defaultMaxTokens:output})});
  ctx.provide('tokenMeter',{measure:()=>({totalTokens:tokens})});ctx.provide('sessions',{});
  ctx.provide('toolResultPruner',{pruneSession(){throw Error('THRESHOLD_REACHED');}});
  try{
    await ctx.plugin(BasicCompactionEngine,structuredClone(PUBLIC_COMPACTION));
    const session=Session.create('synthetic-capacity'),agent={session};
    for(const capacity of [8192,32768,65536,128000,262144,1048576]){
      contextWindow=capacity;output=Math.min(8192,Math.floor(capacity*.1));
      const header={config:{provider:'ghostmetal',model:'synthetic-new-route',maxTokens:output}};
      tokens=Math.floor(capacity*PUBLIC_COMPACTION.thresholdRatio)-1;assert.equal(await ctx.compaction.compactPressure(agent,header,new AbortController().signal,false),null);
      tokens=Math.floor(capacity*PUBLIC_COMPACTION.thresholdRatio);await assert.rejects(ctx.compaction.compactPressure(agent,header,new AbortController().signal,false),/THRESHOLD_REACHED/);
    }
    contextWindow=1048576;output=32768;const header={config:{provider:'ghostmetal',model:BASELINE_COMPACTION.modelPolicies[0].model,maxTokens:output}};
    tokens=Math.floor(contextWindow*BASELINE_COMPACTION.modelPolicies[0].thresholdRatio)-1;assert.equal(await ctx.compaction.compactPressure(agent,header,new AbortController().signal,false),null);
    tokens++;await assert.rejects(ctx.compaction.compactPressure(agent,header,new AbortController().signal,false),/THRESHOLD_REACHED/);
    assert.equal(ctx.compaction.config.maxOverflowRetries,0);
    return{status:'NATIVE_COMPACTION_THRESHOLDS_PASSED',checkedCapacities:7,earlyPressureCompaction:false,automaticOverflowRetries:0,modelCalls:0};
  }finally{await ctx.fiber.dispose();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)checkCompaction(process.argv[2]).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.message);process.exitCode=1;});
