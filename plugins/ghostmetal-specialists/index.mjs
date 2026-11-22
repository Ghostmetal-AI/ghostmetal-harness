import {ToolExecutionPipeline} from '@deepseek-ai/dsh-tools/pipeline';
import {loadRoles, checkedRole, rolePrompt} from './roles.mjs';

export const name = 'ghostmetal-specialists';
export const inject = ['tools','agentTeams'];
const output = {schema:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string'}}},render:(_args,value)=>[{type:'text',text:value.text}]};
export async function apply(ctx) {
  const roles = await loadRoles(), byId = new Map(roles.map(role=>[role.id,role]));
  const pipeline = new ToolExecutionPipeline(ctx);
  ctx.tools.register({name:'specialist_roles',description:'List the reviewed specialist role IDs available for native Team delegation. Role guidance does not grant tools or model permissions.',parameters:{},output,
    async execute(){return {text:JSON.stringify({roles:roles.map(({id,description,sha256})=>({id,description,sha256})),guidanceOnly:true})};}});
  ctx.tools.register({name:'spawn_specialist',description:'Delegate one bounded task to a native Team teammate with an exact reviewed role. Team Lead only. Uses the existing native subagent/subagent_fork delegation policy, model, permissions and lifecycle; no automatic private-memory lookup. Prefer fresh unless inheriting the Lead context is necessary.',
    parameters:{role:{type:'string',enum:roles.map(role=>role.id),required:true},name:{type:'string',required:true,description:'Unique lower-kebab-case teammate name (at most 32 characters; lead is reserved).'},task:{type:'string',required:true,description:'Self-contained scoped task and relevant evidence only; maximum 12000 characters.'},context:{type:'string',enum:['fresh','fork'],description:'Native Team context policy, default fresh.'}},output,
    async execute(args,exec){
      exec.signal.throwIfAborted();
      if (!args || Object.keys(args).some(key=>!['role','name','task','context'].includes(key))) throw Error('SPECIALIST_ARGUMENTS_INVALID');
      const subagents = ctx.get?.('subagents') ?? ctx.root?.get?.('subagents');
      const isLead = typeof ctx.agentTeams?.membership === 'function'
        ? Boolean(exec.agent) && ctx.agentTeams.membership(exec.agent).role === 'lead'
        : Boolean(exec.agent && subagents && typeof subagents.rootOf === 'function' && subagents.rootOf(exec.agent) === exec.agent);
      if (!isLead) throw Error('TEAM_LEAD_REQUIRED');
      const role = byId.get(args.role); if (!role) throw Error('SPECIALIST_ROLE_UNKNOWN');
      const requestedContext = args.context ?? 'fresh';
      if (typeof args.name !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(args.name) || args.name.length > 64 || !['fresh','fork'].includes(requestedContext)) throw Error('SPECIALIST_ARGUMENTS_INVALID');
      await checkedRole(role); exec.signal.throwIfAborted();
      const nativeSubagentTool = requestedContext === 'fork' ? 'subagent_fork' : 'subagent';
      const useUnifiedSubagent = Boolean(ctx.tools.get(nativeSubagentTool, exec.agent));
      const targetTool = useUnifiedSubagent ? nativeSubagentTool : 'spawn_teammate';
      if (useUnifiedSubagent && (args.name.length > 32 || args.name === 'lead')) throw Error('SPECIALIST_ARGUMENTS_INVALID');
      const nestedArgs = useUnifiedSubagent
        ? {name:args.name,description:`${role.id}: delegated specialist task`,prompt:rolePrompt(role,args.task)}
        : {name:args.name,description:`${role.id}: delegated specialist task`,prompt:rolePrompt(role,args.task),context:requestedContext};
      // Dispatch the actual native tool through its shared policy pipeline.
      // Scoped restrictions, approvals, guards and configured spawn providers
      // must apply exactly as they do for an ordinary native delegation call.
      const prepared = await pipeline.prepare({name:targetTool,arguments:nestedArgs,agent:exec.agent,signal:exec.signal,
        callId:`${exec.callId}:specialist`,rootCallId:exec.rootCallId??exec.callId,parent:exec.token,toolSet:exec.toolSet});
      const result = await pipeline.complete(prepared.exec,prepared.kind==='dispatch'?await pipeline.dispatch(prepared.exec):prepared);
      for (const context of result.additionalContexts??[]) exec.deferContext(context);
      if (result.isError) throw Object.assign(Error(result.error.message),{code:result.error.info?.code??'SPECIALIST_DELEGATION_FAILED'});
      if (result.concludesTurn) exec.concludeTurn();
      const member = result.value?.member ?? {name:result.value?.name ?? args.name,target:result.value?.name ?? args.name};
      return {text:JSON.stringify({member,role:{id:role.id,sha256:role.sha256},context:requestedContext,guidanceOnly:true})};
    }});
}
