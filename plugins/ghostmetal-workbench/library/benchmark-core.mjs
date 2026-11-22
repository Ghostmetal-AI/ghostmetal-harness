import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {SemanticEngine,Library} from './index.mjs';

/** Synthetic benchmark only. Semantic weights are loaded only with --semantic. */
export async function runBenchmark({directory,semantic=false}={}){
  if(typeof directory!=='string'||!directory.trim())throw Error('An explicit fresh benchmark directory is required');
  const dir=path.resolve(directory);await mkdir(dir,{recursive:false});
  const files=path.join(dir,'files');await mkdir(files);
  const documents=[
    {id:'primers',text:'PCR primer design: choosing oligonucleotide sequences with suitable melting temperature and target specificity.'},
    {id:'exam',text:'Four chemistry examination versions with answer keys and student assessment questions.'},
    {id:'schedule',text:'Расписание заседаний и рабочих совещаний на учебный год.'},
  ];
  for(const item of documents)await writeFile(path.join(files,item.id+'.txt'),item.text,'utf8');
  const engine=semantic?new SemanticEngine({cacheDir:path.join(dir,'models')}):{
    model:'disabled-for-lexical-benchmark',status:()=>({mode:'lexical_fallback',reason:'Semantic benchmark not requested'}),
    async ready(){throw Error('Semantic benchmark not requested');},async close(){},
  };
  const library=new Library({databasePath:path.join(dir,'benchmark.sqlite'),roots:[{project:files,path:files}],semantic:engine,
    extractor:async file=>({format:'txt',chunks:[{text:await readFile(file,'utf8'),locator:{type:'paragraph',number:1}}],metadata:{synthetic:true}})});
  try{
    const refresh=await library.refresh();assert.equal(refresh.indexed,3);assert.equal(refresh.errors.length,0);
    const exam=await library.search('chemistry examination',{project:files,limit:3});assert.equal(exam.results[0]?.filename,'exam.txt');
    const multilingual=semantic?await engine.rank('подбор олигонуклеотидов для ПЦР',documents):null;
    if(multilingual)assert.equal(multilingual[0].id,'primers');
    const report={schemaVersion:1,synthetic:true,semanticRequested:semantic,createdAt:new Date().toISOString(),
      refresh:{indexed:refresh.indexed,errors:refresh.errors},model:engine.status(),examHit:exam.results[0].filename,
      multilingual:multilingual?.map(({id,semanticScore})=>({id,score:semanticScore}))??null};
    await writeFile(path.join(dir,'result.json'),JSON.stringify(report,null,2));return report;
  }finally{await library.close();}
}
