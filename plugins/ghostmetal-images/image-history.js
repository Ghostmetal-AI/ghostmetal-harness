// Session-derived metadata only. No image bytes, prompts, file writes or cross-chat lookup.
const IMAGE_TOOLS = new Set(['generate_image','edit_image','recover_image']);
export function lastImageRef(content) {
  for (let i = (content?.length ?? 0) - 1; i >= 0; i--) {
    const part = content[i], ref = part?.attachment;
    if (part?.type !== 'image' || !ref || typeof ref.attachmentId !== 'string' || !ref.attachmentId ||
        typeof ref.mediaType !== 'string' || !ref.mediaType.startsWith('image/') ||
        !['bytes','width','height'].every(k=>Number.isSafeInteger(ref[k])&&ref[k]>0)) continue;
    const result={attachmentId:ref.attachmentId,mediaType:ref.mediaType,bytes:ref.bytes,width:ref.width,height:ref.height};
    if(typeof ref.name==='string')result.name=ref.name;
    if(ref.originalDimensions&&['width','height'].every(k=>Number.isSafeInteger(ref.originalDimensions[k])&&ref.originalDimensions[k]>0))result.originalDimensions={width:ref.originalDimensions.width,height:ref.originalDimensions.height};
    return result;
  }
  return null;
}
export function initialImageHistory() { return {latest:null,pending:[]}; }
export function foldImageHistory(state,event) {
  const data=event.data??{};
  // A projection/offload rewrite is not a newly attached or generated image.
  if(event.surfaceOp?.op==='replace')return state;
  if(event.type==='user/message'&&data.source?.kind==='user') {
    const latest=lastImageRef(data.content);return latest?{...state,latest}:state;
  }
  if(event.type==='tool/call'&&IMAGE_TOOLS.has(data.name)&&typeof data.callId==='string')return {...state,pending:[...state.pending.filter(id=>id!==data.callId),data.callId]};
  if(event.type==='tool/result') {
    const message=data.message,callId=message?.toolCallId;
    if(!state.pending.includes(callId))return state;
    const pending=state.pending.filter(id=>id!==callId);
    const latest=message.isError===true?null:lastImageRef(message.content);
    return {...state,pending,...(latest?{latest}:{})};
  }
  if(event.type==='turn/end'&&state.pending.length)return {...state,pending:[]};
  return state;
}
export function imageHistoryDefinition(z) {
  const ref=z.object({attachmentId:z.string(),mediaType:z.string(),bytes:z.number().int().positive(),width:z.number().int().positive(),height:z.number().int().positive(),name:z.string().optional(),originalDimensions:z.object({width:z.number().int().positive(),height:z.number().int().positive()}).optional()});
  return {key:'gmImageSource',stateVersion:1,stateSchema:z.object({latest:ref.nullable(),pending:z.array(z.string())}),init:initialImageHistory,apply:foldImageHistory};
}
export function imageFromDerivedMessages(session) {
  if(typeof session?.deriveMessages!=='function')return null;
  let state=initialImageHistory();
  for(const message of session.deriveMessages()) {
    if(message.role==='user')state=foldImageHistory(state,{type:'user/message',data:message});
    else if(message.role==='assistant') {
      for(const part of message.content??[])if(part.type==='tool-call')state=foldImageHistory(state,{type:'tool/call',data:{callId:part.id,name:part.name}});
    } else if(message.role==='tool')state=foldImageHistory(state,{type:'tool/result',data:{message}});
  }
  return state.latest;
}
