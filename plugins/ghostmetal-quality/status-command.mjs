// This is a finite local command protocol, not a general intent classifier.
// Unknown or mixed requests keep the ordinary model and all artifact checks.
const normalize=text=>text.normalize('NFKC').replace(/\s+/gu,' ').trim().toLocaleLowerCase('ru-RU');
export const STATUS_PROBE_TEXT='Служебная проверка после перезапуска Desktop в этом же длинном чате. Не редактируй документы, не начинай новый аудит и не запускай сжатие. Вызови quality_runtime ровно один раз. Затем кратко сообщи: доступен ли runtime; каков фактический статус acceptance (null/not_checked нельзя выдавать за passed); имя текущей презентации из контекста. Это проверка продолжения чата после перезапуска, не команда переработать лекцию.';
export const NATIVE_STATUS_TEXT='Покажи статус runtime и текущей презентации без изменений и аудита.';
const toolForms=new Set([
  STATUS_PROBE_TEXT,
  'Вызови quality_runtime ровно один раз. Не редактируй документы и не начинай новый аудит. Сообщи фактический статус runtime и acceptance.'
].map(normalize));
const commandForms=new Set([NATIVE_STATUS_TEXT,'Покажи статус runtime.','Покажи статус среды.'].map(normalize));
export function statusRequestMode(text){if(typeof text!=='string')return;const value=normalize(text);return commandForms.has(value)?'command':toolForms.has(value)?'tool':undefined;}
export const isNativeStatusRequest=text=>statusRequestMode(text)==='command';
export const isStrictStatusRequest=text=>statusRequestMode(text)!==undefined;
const handled=new WeakMap();
export function isNativeStatusTurn(session,turn){const record=handled.get(session);return Boolean(record)&&Number.isInteger(turn)&&record.turn===turn;}
export function isNativeStatusMessage(session,messageId){const record=handled.get(session);return Boolean(record)&&typeof messageId==='string'&&messageId.length>0&&record.messageId===messageId;}
const textOf=message=>(message.content??[]).map(block=>block.text??'').join('\n');

export function installNativeStatusCommand(ctx,{stateFor,event=()=>{}}){
  ctx.on('agent/pre-step',async(payload,next)=>{
    const {agent,messages,turn,step,signal}=payload;
    const original=messages.length===1?messages[0]:undefined;
    const statusMode=original?statusRequestMode(textOf(original)):undefined;
    const eligible=step===1&&!signal.aborted&&original?.role==='user'&&original.source?.kind==='user'&&Boolean(original.id)&&original.content?.length>0&&original.content.every(b=>b.type==='text')&&statusMode!==undefined;
    if(!eligible||agent.session.header.origin==='subagent'||!ctx.commands.find(agent,'quality-status'))return next();
    const state=stateFor(agent);
    // Admission precedes the loop's original-user commit. Match stateFor's
    // existing per-request contract lifetime without waiving an operator bind.
    if(state.contract&&!(state.source==='agent-declared-public-contract'&&state.requestId!==original.id))return next();
    if(ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(agent.session.id))return next();
    // A module-private, exact-session marker lets lifecycle consumers avoid
    // treating this command observation as a new research/work-memory turn.
    handled.set(agent.session,{turn,messageId:original.id});
    // Explicit tool requests retain their real model/tool path, while the
    // same exact-turn marker prevents unrelated recall and memory extraction.
    if(statusMode==='tool')return next();
    signal.throwIfAborted();
    // Public append of the unchanged claimed input preserves both the user's
    // visible message and SessionController's rpcId-based retry idempotency.
    agent.session.append('user/message',original,{surfaceOp:'append'});
    const execution=await ctx.commands.execute(agent,'/quality-status',[],signal);
    if(execution?.result?.kind!=='success')throw new Error(execution?.result?.text??'Native quality status command did not complete');
    event('native_status_command',agent,{turn,requestId:original.id,commandId:execution.commandId,status:'completed',externalModelCalls:0});
    // An empty first-step decision is the native no-model completed-turn path.
    return {kind:'enter',messages:[]};
  },{prepend:true});
}
