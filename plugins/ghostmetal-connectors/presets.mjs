import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export const PRESETS=Object.freeze([
  {id:'deepseek',name:'DeepSeek',description:'A second AI for bounded reviews and questions. Uses your DeepSeek key; API usage is billed by DeepSeek.',keyRequired:true,url:'https://api.deepseek.com'},
  {id:'context7',name:'Context7',description:'Current library and API documentation. An API key is recommended for higher limits.',keyRequired:false,url:'https://mcp.context7.com/mcp'},
  {id:'github',name:'GitHub · read only',description:'Read repositories, issues and pull requests with your GitHub token. This preset exposes read-only tools.',keyRequired:true,url:'https://api.githubcopilot.com/mcp/readonly'},
  {id:'custom-http',name:'Custom MCP · HTTP',description:'Connect a server you trust. Its tool calls use normal app permissions.',keyRequired:false},
  {id:'custom-stdio',name:'Custom MCP · local command',description:'Runs a local program when you connect. Review its exact command first. Nothing is installed automatically.',keyRequired:false},
]);
const text=(value,max=4096)=>typeof value==='string'&&value.length<=max&&!/[\0\r\n]/.test(value);
export function validateConnection(input){
  const preset=PRESETS.find(x=>x.id===input?.preset);
  if(!preset)throw Error('UNKNOWN_CONNECTOR_PRESET');
  const value={preset:preset.id,label:input.label||preset.name,key:input.key||''};
  if(!text(value.label,100)||!text(value.key,16384))throw Error('INVALID_CONNECTOR_FIELDS');
  if(preset.keyRequired&&!value.key.trim())throw Error('CONNECTOR_KEY_REQUIRED');
  if(preset.id==='custom-http'){
    let url;try{url=new URL(input.url);}catch{throw Error('INVALID_CONNECTOR_URL');}
    const host=url.hostname.toLowerCase();
    const loopback=['127.0.0.1','localhost','[::1]'].includes(host);
    const forbiddenHost=host==='metadata.google.internal'
      || host==='metadata.goog'
      || host==='0.0.0.0'
      || host==='[::]'
      || host==='[0:0:0:0:0:0:0:0]'
      || host==='[fd00:ec2::254]'
      || host.startsWith('169.254.')
      || host==='[fe80::]'
      || host.startsWith('[fe80:')
      || host.startsWith('[::ffff:a9fe:')
      || host.startsWith('[::ffff:169.254.')
      || host==='[::ffff:0:0]'
      || host==='[::ffff:0.0.0.0]';
    if(forbiddenHost)throw Error('CONNECTOR_URL_FORBIDDEN_HOST');
    if(url.username||url.password||url.search||url.hash||(url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback)))throw Error('CONNECTOR_URL_REQUIRES_HTTPS_NO_CREDENTIALS');
    value.url=url.href;
  }
  if(preset.id==='custom-stdio'){
    if(!text(input.command)||!path.isAbsolute(input.command))throw Error('ABSOLUTE_EXECUTABLE_REQUIRED');
    if(!Array.isArray(input.args)||input.args.length>40||input.args.some(x=>!text(x)))throw Error('INVALID_CONNECTOR_ARGUMENTS');
    if(input.args.some(arg=>/^(?:--(?:api[-_]?key|access[-_]?token|token|password|secret))(?:=|$)/i.test(arg))||
      (value.key&&[input.command,input.cwd||'',...input.args].some(arg=>arg.includes(value.key))))throw Error('USE_SECRET_FIELD');
    if(input.cwd&&(!path.isAbsolute(input.cwd)||!text(input.cwd)))throw Error('ABSOLUTE_WORKING_DIRECTORY_REQUIRED');
    if(value.key&&!/^[A-Z_][A-Z0-9_]{0,63}$/.test(input.keyEnv||''))throw Error('SECRET_ENV_NAME_REQUIRED');
    const reservedEnv=/^(?:NODE_OPTIONS|NODE_EXTRA_CA_CERTS|NODE_PATH|NODE_TLS_REJECT_UNAUTHORIZED|ELECTRON_RUN_AS_NODE|LD_.*|DYLD_.*|PATH|PATHEXT|COMSPEC|SHELL|ENV|BASH_ENV|ZDOTDIR|CDPATH|IFS|PROMPT_COMMAND|PSMODULEPATH|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|PYTHONUSERBASE|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|GHOSTMETAL_API_KEY|GM_SIDECAR_TOKEN|GM_RUST_RPC_TOKEN|GM_CLI_BRIDGE_TOKEN|GIT_SSH_COMMAND|GIT_EXEC_PATH|GIT_CONFIG_.*|PERL5OPT|RUBYOPT|JAVA_TOOL_OPTIONS)$/;
    if(value.key&&reservedEnv.test(input.keyEnv||''))throw Error('RESERVED_SECRET_ENV_NAME');
    Object.assign(value,{command:input.command,args:[...input.args],cwd:input.cwd||'',keyEnv:input.keyEnv||''});
  }
  return value;
}
export function bridgeConfig(id,value,{node=process.execPath}={}){
  // Native DSH limits serverName to 32 characters; full UUIDs exceed it.
  const common={serverName:connectorNamespace(id),toolCallTimeoutMs:90000,failOnStartupError:true,maxInstructionBytes:4096,
    reconnect:{initialDelayMs:1000,maxDelayMs:1000,maxAttempts:1}};
  if(value.preset==='deepseek'){
    const proxyEnv={};
    for(const k of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy'])if(process.env[k])proxyEnv[k]=process.env[k];
    if(process.env.DSH_HOME)proxyEnv.GM_PROXY_SETTINGS_PATH=path.join(process.env.DSH_HOME,'performance','network-proxy.json');
    return{...common,transport:'stdio',command:node,args:[fileURLToPath(new URL('./deepseek-server.mjs',import.meta.url))],
      env:{...proxyEnv,DEEPSEEK_API_KEY:value.key},cwd:path.dirname(fileURLToPath(import.meta.url))};
  }
  if(value.preset==='custom-stdio')return{...common,transport:'stdio',command:value.command,args:value.args,cwd:value.cwd,
    env:value.key?{[value.keyEnv]:value.key}:{}};
  const preset=PRESETS.find(x=>x.id===value.preset);
  return{...common,transport:'streamable-http',url:value.url||preset.url,headers:value.key?{Authorization:'Bearer '+value.key}:{}};
}
export function connectorNamespace(id){return 'gm-'+createHash('sha256').update(String(id)).digest('hex').slice(0,28);}
export function commandPreview(item){
  const value=item.value;if(value.preset!=='custom-stdio')throw Error('NOT_A_LOCAL_COMMAND');
  const preview={command:value.command,args:[...value.args],cwd:value.cwd,envNames:value.key?[value.keyEnv]:[]};
  return {...preview,reviewToken:createHash('sha256').update(JSON.stringify(preview)).digest('hex')};
}
export function publicConnection(item,state={}){
  const value=item.value;
  return{id:item.id,preset:value.preset,label:value.label,enabled:!!item.enabled,keyConfigured:!!value.key,
    endpoint:value.url||PRESETS.find(x=>x.id===value.preset)?.url,
    command:value.command,args:value.preset==='custom-stdio'?value.args.map(()=>'<saved argument>'):undefined,
    status:state.status||'disconnected',toolCount:state.toolCount??0,connectionState:state.connectionState||'not_probed',error:state.error||null};
}
