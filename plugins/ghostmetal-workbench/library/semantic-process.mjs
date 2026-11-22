import {SemanticEngine} from './semantic-runtime.mjs';
let engine,working=false,closed=false,disposing=false;
const queue=[];
const send=value=>{if(process.connected)process.send(value);};
async function finish(){
 if(!closed||working||disposing)return;
 disposing=true;clearInterval(progress);
 try{await engine?.close();}finally{if(process.connected)process.disconnect();}
}
async function drain(){
 if(working||closed||!engine)return;
 working=true;
 try{
  while(queue.length&&!closed){
   queue.sort((a,b)=>(a.priority??0)-(b.priority??0)||a.id-b.id);
   const job=queue.shift();
   try{
    let result;
    if(job.method==='ready'){await engine.ready();result=true;}
    else if(job.method==='embed')result=await engine.embed(job.args[0]);
    else throw Error('Unknown semantic operation');
    send({id:job.id,result,status:engine.status()});
   }catch(e){send({id:job.id,error:String(e.message),status:engine.status()});}
  }
 }finally{working=false;await finish();}
}
process.on('message',message=>{
 if(message.init){engine=new SemanticEngine(message.init);return;}
 if(message.shutdown){closed=true;queue.length=0;void finish();return;}
 if(closed)return;
 queue.push(message);void drain();
});
// A dead parent must not leave an indexer running.
process.on('disconnect',()=>process.exit(0));
const progress=setInterval(()=>{if(engine?.state.mode==='loading')send({status:engine.status()});},250);progress.unref();
