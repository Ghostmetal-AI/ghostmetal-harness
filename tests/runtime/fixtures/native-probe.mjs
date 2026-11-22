import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { Session } from '@deepseek-ai/dsh-session';
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm';
export const name = 'gm-native-smoke-probe';
export const inject = ['typert', 'tools', 'attachments', 'fs', 'sessionProjections', 'sessions'];
const initializers = [];
class NativeProbe extends TypertRemoteService {
  constructor(ctx) { super(ctx, 'gmNativeProbe'); for (const fn of initializers) fn.call(this); this.ctx = ctx; }
  async status() {
    return { tools: ['generate_image', 'edit_image', 'recover_image', 'image_quote', 'image_models'].map(name => ({ name, registered: !!this.ctx.tools.get(name) })),
      attachments: typeof this.ctx.attachments.saveImage === 'function', filesystem: typeof this.ctx.fs.resolve === 'function',
      sessionProjections: typeof this.ctx.sessionProjections.register === 'function' };
  }
  async bootStatus() {
    const tools=['quality_runtime','artifact_contract','artifact_check','workspace_search','workspace_status',
      'assurance_status','lessons_search','lessons_propose','specialist_roles','spawn_specialist'];
    const services=['agentTeams','subagents','skills','llm','gmLayaSettings','gmTerraphimSettings','gmConnectors'];
    const missing=[...tools.filter(name=>!this.ctx.tools.get(name)),...services.filter(name=>!this.ctx.get(name))];
    return {ready:missing.length===0,missing};
  }
  async fullStatus() {
    const skills = await this.ctx.get('skills').snapshot({ signal: AbortSignal.timeout(5000) });
    // Resolve actual native adapter contracts before any network operation.
    // A route name alone is insufficient: omitted reasoningEfforts rejects
    // an explicit low selection before the first request can be sent.
    const modelPreparation = await Promise.all(['glm-5.3-long', 'glm-5.3', 'qwen-3.8-next'].map(async model => {
      const prepared = await this.ctx.get('llm').prepareCall({ provider: 'ghostmetal', model, reasoningEffort: 'low', maxTokens: 512 });
      return { model: prepared.config.model, reasoningEffort: prepared.config.reasoningEffort, maxTokens: prepared.config.maxTokens };
    }));
    return { teams: typeof this.ctx.get('agentTeams')?.getTask === 'function' && typeof this.ctx.get('subagents')?.rootOf === 'function',
      modelPreparation,
      skills: { complete: skills.complete, names: skills.skills.map(skill => skill.name) },
      tools: ['quality_runtime', 'artifact_contract', 'artifact_check', 'workspace_search', 'workspace_status',
        'assurance_status', 'lessons_search', 'lessons_propose', 'specialist_roles', 'spawn_specialist'].map(name => ({ name, registered: !!this.ctx.tools.get(name) })) };
  }
  async teamLifecycle() {
    // This fixture is copied only into an isolated native-smoke-* directory.
    const run = process.cwd();
    assert(path.basename(run).startsWith('native-smoke-'), 'ISOLATED_TEAM_FIXTURE_REQUIRED');
    const cwd = path.join(run, 'team-workspace'); fs.mkdirSync(cwd, {recursive: true});
    let llmCalls = 0;
    const denyModel = this.ctx.on('llm/stream', () => { llmCalls++; throw Error('TEAM_FIXTURE_FORBIDS_LLM'); });
    try {
      const created = await this.ctx.get('sessionController').create({cwd});
      const agent = this.ctx.get('agents').get(created.sessionId); assert(agent);
      const signal = AbortSignal.timeout(20000);
      const invoke = async (name, args = {}) => {
        const tool = this.ctx.tools.get(name, agent); assert(tool, 'Missing scoped tool ' + name);
        const value = await tool.execute(args, {agent, signal, name, arguments: args, callId: name, rootCallId: name, token: Symbol(name), deferContext() {}, concludeTurn() {}});
        return typeof value?.text === 'string' ? JSON.parse(value.text) : value;
      };
      for (const name of ['subagent', 'subagent_fork', 'send_message', 'list_agents', 'wait_agent', 'team_task_create', 'team_task_update', 'artifact_bind', 'artifact_stage', 'artifact_publish']) assert(this.ctx.tools.get(name, agent), name);
      const members = await invoke('list_agents'); assert(members.some(member => member.name === 'lead'));
      const status = await invoke('assurance_status'); assert(status.team?.id);
      const createdTask = await invoke('team_task_create', {subject: 'Synthetic public-profile lifecycle', description: 'Publish one synthetic text file with ownership and content checks.', write_scopes: ['team-lifecycle.txt']});
      const claimed = await invoke('team_task_update', {task_id: createdTask.id, expected_revision: createdTask.revision, action: 'claim'});
      assert.equal(claimed.status, 'in_progress');
      const task = {teamId: status.team.id, taskId: claimed.id, revision: claimed.revision};
      const bound = await invoke('artifact_bind', {task, relativePath: 'team-lifecycle.txt', expectedHash: null});
      const content = 'Synthetic Team artifact; no user content or model call.\n';
      const staged = await invoke('artifact_stage', {task, artifactId: bound.id, expectedBaseHash: null, content});
      await invoke('artifact_publish', {task, artifactId: bound.id, candidateHash: staged.candidateHash, expectedBaseHash: null});
      assert.equal(fs.readFileSync(path.join(cwd, 'team-lifecycle.txt'), 'utf8'), content);
      await invoke('artifact_handoff', {task, artifactId: bound.id, summary: 'Synthetic bytes verified against expected content.', evidenceRefs: []});
      await invoke('artifact_release', {task, artifactId: bound.id});
      const completed = await invoke('team_task_update', {task_id: claimed.id, expected_revision: claimed.revision, action: 'complete'});
      assert.equal(completed.status, 'completed'); assert.equal(llmCalls, 0);
      return {status: 'TEAM_ARTIFACT_LIFECYCLE_PASSED', scopedTeamTools: true, taskCompleted: true, artifactPublished: true, handoffAndRelease: true, llmCalls, syntheticOnly: true};
    } finally { denyModel(); }
  }
  async historicalReplay() {
    const digest = value => createHash('sha256').update(value).digest('hex');
    let events, header, fileHash, raw, frames = 0;
    if (process.env.GM_NATIVE_REPLAY_PATH) {
      raw = fs.readFileSync(process.env.GM_NATIVE_REPLAY_PATH); fileHash = digest(raw);
      let offset = 0, expanded = 0; const chunks = [];
      while (offset < raw.length) {
        const result = zlib.zstdDecompressSync(raw.subarray(offset), { info: true, maxOutputLength: 256 * 1024 * 1024 - expanded });
        const consumed = result.engine.bytesWritten;
        if (!Number.isSafeInteger(consumed) || consumed <= 0 || consumed > raw.length - offset) throw Error('INCOMPLETE_HISTORICAL_FRAME');
        offset += consumed; expanded += result.buffer.length; frames++; chunks.push(result.buffer);
      }
      const text = Buffer.concat(chunks).toString('utf8'); if (!text.endsWith('\n')) throw Error('INCOMPLETE_HISTORICAL_JSONL');
      const rows = text.trimEnd().split('\n').map(line => JSON.parse(line)), physical = rows.shift();
      if (physical.type !== 'session' || physical.isSeeded !== false) throw Error('UNSUPPORTED_HISTORICAL_FIXTURE');
      const { type, ...metadata } = physical; header = metadata; events = rows;
    } else {
      // Generate only synthetic data. The restoring store below must obtain the
      // interpreter from the profile's registration, never an explicit argument.
      const source = Session.create('synthetic-historical-replay', undefined, undefined, 0, this.ctx.sessions.messageProjections);
      const event = source.append('user/message', { id: 'old-image', role: 'user', source: { kind: 'user' }, content: [
        { type: 'image', attachment: { attachmentId: 'synthetic-old-image', mediaType: 'image/png', bytes: 8, width: 1, height: 1 } },
      ] }, { surfaceOp: 'append' });
      source.append('image/offload', { targets: [{ seq: event.seq, imageIndexes: [0] }] });
      header = structuredClone(source.header); events = structuredClone(source.snapshotEvents());
    }
    const eventHash = digest(JSON.stringify(events)), count = events.length;
    const restored = this.ctx.sessions.prepare(header.id, { seed: events, meta: header, inheritedEventCount: 0, eventState: 'detached' });
    const derived = restored.deriveMessages(), replayed = restored.snapshotEvents(), added = replayed.slice(count);
    if (digest(JSON.stringify(replayed.slice(0, count))) !== eventHash || digest(JSON.stringify(events)) !== eventHash) throw Error('HISTORICAL_PREFIX_CHANGED');
    if (added.length > 1 || added.some(event => event.type !== 'session/end-seed')) throw Error('UNEXPECTED_REPLAY_MUTATION');
    if (raw && digest(fs.readFileSync(process.env.GM_NATIVE_REPLAY_PATH)) !== fileHash) throw Error('HISTORICAL_FIXTURE_CHANGED');
    return { source: raw ? 'immutable-real-chat-copy' : 'synthetic-history', events: count, physicalFrames: frames,
      priorImageOffloads: events.filter(event => event.type === 'image/offload').length, derivedMessages: derived.length,
      registeredInterpreters: this.ctx.sessions.messageProjections.filter(projection => projection.type === 'image/offload').length,
      storedPrefixUnchanged: true, ephemeralEndSeedMarkers: added.length, modelCalled: false, persistedWrites: false };
  }
  async specialistLifecycle() {
    const run = process.cwd(); assert(path.basename(run).startsWith('native-smoke-'));
    const cwd = path.join(run, 'specialist-workspace'); fs.mkdirSync(cwd, {recursive:true});
    let syntheticCompletions=0;const release=Promise.withResolvers();
    const provider='specialist-native-fixture';
    class FixtureAdapter extends LlmAdapter {
      async resolveModel(provider,id){return{provider,id,name:id,context:{contextWindow:1048576},defaultMaxTokens:512};}
      async *stream(){
        syntheticCompletions++;if(syntheticCompletions>1)await release.promise;
        yield {type:'block-start',index:0,blockType:'text'};
        yield {type:'text-delta',index:0,text:'Synthetic specialist fixture completed.'};
        yield {type:'block-end',index:0,block:{type:'text',text:'Synthetic specialist fixture completed.'}};
        yield {type:'usage',usage:{inputTokens:1,outputTokens:1}};
        yield {type:'finish',reason:{kind:'stop'}};
      }
    }
    const disposeAdapter=this.ctx.get('llm').registerAdapter([provider],new FixtureAdapter());
    const intercept=this.ctx.on('llm/stream',(options,next)=>{if(options.provider!==provider)throw Error('SPECIALIST_FIXTURE_FORBIDS_EXTERNAL_LLM');return next();});
    let removeGuard;
    try {
      const created=await this.ctx.get('sessionController').create({cwd}),lead=this.ctx.get('agents').get(created.sessionId);
      lead.model.select({provider,model:'synthetic-specialist'});
      // Native delegation inherits the parent's actual request header, not an
      // unexecuted model-selection event. Exercise that normal lifecycle first.
      lead.followup(createUserMessage({content:[{type:'text',text:'Synthetic parent preparation. Reply briefly.'}],source:{kind:'user'}}));
      await Promise.race([lead.whenIdle(),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('SYNTHETIC_PARENT_DEADLINE')),3000);timer.unref();})]);
      assert.equal(syntheticCompletions,1,'SYNTHETIC_PARENT_NOT_COMPLETED: '+JSON.stringify(lead.session.snapshotEvents().filter(e=>e.type==='turn/end').map(e=>e.data)));
      assert.equal(lead.session.requestHeader()?.config.provider,provider);
      const signal=AbortSignal.timeout(15000);
      const invoke=async(agent,name,args={})=>{
        const tool=this.ctx.tools.get(name,agent);assert(tool,name);
        const value=await tool.execute(args,{agent,signal,name,arguments:args,callId:'specialist-fixture',rootCallId:'specialist-fixture',token:Symbol('fixture'),deferContext(){},concludeTurn(){}});
        return JSON.parse(value.text);
      };
      const list=await invoke(lead,'specialist_roles');assert.equal(list.roles.length,33);
      removeGuard=this.ctx.tools.guard(exec=>exec.name==='subagent'?'SPECIALIST_FIXTURE_DENIED':undefined);
      await assert.rejects(invoke(lead,'spawn_specialist',{role:'code-reviewer',name:'denied-reviewer',task:'Do not execute; test denial.'}),/SPECIALIST_FIXTURE_DENIED/);
      removeGuard();removeGuard=null;
      assert.equal((await this.ctx.get('subagents').listDescendants(lead.id,signal)).length,0);
      const result=await invoke(lead,'spawn_specialist',{role:'code-reviewer',name:'fixture-reviewer',task:'Read only the supplied synthetic statement. Do not call tools or write files.'});
      assert.equal(result.role.id,'code-reviewer');assert.equal(result.role.sha256,list.roles.find(role=>role.id==='code-reviewer').sha256);
      assert.equal(result.context,'fresh');assert.equal(result.member.target,'fixture-reviewer');
      const member=(await this.ctx.get('subagents').listDescendants(lead.id,signal)).find(entry=>(entry.path??entry.id)==='fixture-reviewer'),child=this.ctx.get('agents').get(member?.id);assert(child);
      const events=JSON.stringify(child.session.snapshotEvents());assert(events.includes(result.role.sha256));assert(events.includes('Read only the supplied synthetic statement.'));
      await assert.rejects(invoke(child,'spawn_specialist',{role:'architect',name:'nested-reviewer',task:'Must not run.'}),/TEAM_LEAD_REQUIRED/);
      release.resolve();const deadline=Date.now()+3000;while((child.status==='running'||syntheticCompletions<2)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
      assert.notEqual(child.status,'running');assert(syntheticCompletions>=2);
      return {status:'SPECIALIST_NATIVE_LIFECYCLE_PASSED',roles:33,roleBytesBound:true,nativeGuardDenied:true,nonLeadDenied:true,
        nativeChildCreated:true,syntheticCompletions,paidCalls:0,syntheticOnly:true};
    } finally {release.resolve();removeGuard?.();intercept();disposeAdapter();}
  }
}
Remote(NativeProbe.prototype.status, { kind: 'method', name: 'status', static: false, private: false, addInitializer: fn => initializers.push(fn) });
Remote(NativeProbe.prototype.bootStatus, { kind: 'method', name: 'bootStatus', static: false, private: false, addInitializer: fn => initializers.push(fn) });
Remote(NativeProbe.prototype.fullStatus, { kind: 'method', name: 'fullStatus', static: false, private: false, addInitializer: fn => initializers.push(fn) });
Remote(NativeProbe.prototype.teamLifecycle, { kind: 'method', name: 'teamLifecycle', static: false, private: false, addInitializer: fn => initializers.push(fn) });
Remote(NativeProbe.prototype.historicalReplay, { kind: 'method', name: 'historicalReplay', static: false, private: false, addInitializer: fn => initializers.push(fn) });
Remote(NativeProbe.prototype.specialistLifecycle, { kind: 'method', name: 'specialistLifecycle', static: false, private: false, addInitializer: fn => initializers.push(fn) });
export function apply(ctx) { new NativeProbe(ctx); }
