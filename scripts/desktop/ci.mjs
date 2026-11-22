import {buildDesktop} from './build.mjs';
if(!['compile','package'].includes(process.env.BUILD_PHASE??''))throw Error('EXPLICIT_BUILD_PHASE_REQUIRED');
await buildDesktop({targetName:process.env.BUILD_TARGET,id:process.env.BUILD_ID,compileOnly:process.env.BUILD_PHASE==='compile'});
