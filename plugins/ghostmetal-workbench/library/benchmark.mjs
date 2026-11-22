import {runBenchmark} from './benchmark-core.mjs';
try { console.log(JSON.stringify(await runBenchmark({directory:process.argv[2],semantic:process.argv.includes('--semantic')}),null,2)); }
catch(error){console.error(String(error.message));process.exitCode=1;}
