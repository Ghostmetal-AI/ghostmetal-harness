import {LayaCore} from './core.mjs';
import {registerLayaSettings} from './settings-service.js';
export const name='ghostmetal-laya';
export const inject=['tools'];
export function apply(ctx,config={}) {
  const core=new LayaCore({stateDir:config.stateDir});
  // Setup and install are UI-only. The solver cannot choose executables, install
  // modules, select directories, enable a device, or write a routing policy.
  ctx.tools.register({name:'local_route_advice',description:'Optional local advisory category for one current message. Does not grant permission, change models, create files, or alter history. Unavailable means continue the normal workflow; never retry in a loop.',
    parameters:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string',minLength:1,maxLength:4000}}},
    output:{schema:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string'}}},render:(_args,value)=>[{type:'text',text:value.text}]},timeoutMs:5000,
    async execute(args){return {text:JSON.stringify(await core.advise(args.text))};}});
  // Cordis accepts a cleanup function (or void), not the Service instance.
  // Register synchronously so the UI route is ready with the plugin lifecycle.
  if(typeof ctx.inject==='function')ctx.inject(['typert'],ui=>{registerLayaSettings(ui,core);});
  ctx.effect?.(()=>()=>core.close(),'ghostmetal-laya:stop-owned-worker');
  return {core,status:()=>core.status(),advise:text=>core.advise(text)};
}
