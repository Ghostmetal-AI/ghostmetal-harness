/** Use only the configured GhostMetal endpoint; never expose credentials/errors. */
export function makeCompletion({apiKey, model='qwen-3.8-next', timeoutMs=45000, fetchImpl=fetch, onUsage=()=>{}}={}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('missing-ghostmetal-credential');
  return async ({system,prompt,maxTokens=2000}) => {
    let response;
    try {
      response=await fetchImpl('https://api.ghostmetal.io/v1/chat/completions', {
        method:'POST', redirect:'error', headers:{'Authorization':`Bearer ${apiKey}`,'Content-Type':'application/json'},
        body:JSON.stringify({model,messages:[{role:'system',content:system},{role:'user',content:prompt}],max_tokens:Math.min(2200,maxTokens),temperature:0,stream:false}),
        signal:AbortSignal.timeout(timeoutMs),
      });
    } catch { throw new Error('ghostmetal-network-or-timeout'); }
    if (!response.ok) throw new Error(`ghostmetal-http-${response.status}`);
    let data;
    try { data=await response.json(); } catch { throw new Error('ghostmetal-invalid-response'); }
    const choice=data?.choices?.[0];
    if(choice?.finish_reason!=='stop'||typeof choice?.message?.content!=='string'||!choice.message.content.trim()) throw new Error('ghostmetal-incomplete-response');
    onUsage({inputTokens:Number(data.usage?.prompt_tokens??0),outputTokens:Number(data.usage?.completion_tokens??0)});
    return choice.message.content;
  };
}
