import path from 'node:path';

export const NARB_PUBLIC_SOURCE_PREFIX='/usr/src/ghostmetal-narb';

// The pinned addon builder invokes C++ directly, ignoring CXXFLAGS. Its argv
// must receive the same map; no shell parses the source prefix on this path.
export function patchNarbBuildForPathMap(source){
 const before='  const args = compileArgs(includeDir);';
 if(source.split(before).length!==2)throw Error('NARB_COMPILER_ARGV_PATCH_CONTEXT');
 return source.replace(before,before+`\n  if (process.platform === 'linux') args.unshift('-ffile-prefix-map=' + root + '/=${NARB_PUBLIC_SOURCE_PREFIX}/');`);
}

// node-gyp's GNU Make generator expands CFLAGS/CXXFLAGS and then passes them
// through a shell. Quote for both layers, without accepting caller flags.
function makeShellArgument(value){
 return "'"+value.replaceAll('$',()=> '$$').replaceAll("'", "'\"'\"'")+"'";
}

export function narbCompilerPathMap(source,platform=process.platform){
 if(platform!=='linux')return {environment:{},receipt:{enabled:false,platform}};
 if(typeof source!=='string'||!path.posix.isAbsolute(source)||/[\0\r\n=]/.test(source))throw Error('NARB_PREFIX_MAP_SOURCE_INVALID');
 const prefix=path.posix.normalize(source).replace(/\/$/,'');
 if(!prefix)throw Error('NARB_PREFIX_MAP_SOURCE_INVALID');
 const flag=`-ffile-prefix-map=${prefix}/=${NARB_PUBLIC_SOURCE_PREFIX}/`;
 const value=makeShellArgument(flag);
 return {environment:{CFLAGS:value,CXXFLAGS:value},receipt:{enabled:true,platform,
  method:'compiler-ffile-prefix-map',destination:NARB_PUBLIC_SOURCE_PREFIX,
  callerCompilerFlagsInherited:false}};
}

export function verifyNarbPathMapping(bytes,source,platform=process.platform){
 if(platform==='linux'&&(bytes.includes(Buffer.from(source))||bytes.includes(Buffer.from(source,'utf16le'))))
  throw Error('NARB_COMPILED_SOURCE_PATH_RETAINED');
}
