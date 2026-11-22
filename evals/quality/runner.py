"""Versioned, bounded GhostMetal eval runner. No oracle is sent to the solver."""
import argparse, concurrent.futures, datetime, hashlib, importlib.util, json, os, shutil, subprocess, sys, threading, time
from contextlib import contextmanager
from pathlib import Path
from runtime_support import (file_lock, default_records_root, process_environment,
                             process_options, stop_process_tree, run_owned,
                             link_directory, prepare_empty_memory, broker_launch, runtime_modules)
from profile_isolation import load_prepared_profile, validate_config
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
from control.admission import read_policy, RunAdmission
from control.identity import canonical, digest, acceptance_receipt
INSTALL=HERE.parent.parent
SHORT=default_records_root().parent/'workspaces'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def deployment_settings(install):
    path=install/'deployment.json'
    return json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {}
def module(name,p):
    spec=importlib.util.spec_from_file_location(name,p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def write(p,value):
    p.parent.mkdir(parents=True,exist_ok=True);tmp=p.with_suffix(p.suffix+'.tmp')
    with tmp.open('w',encoding='utf-8',newline='\n') as f:f.write(json.dumps(value,ensure_ascii=False,indent=2)+'\n');f.flush();os.fsync(f.fileno())
    os.replace(tmp,p)
@contextmanager
def exclusive_runner():
    with file_lock(SHORT/'.runner.lock'):
        yield
def public_contract(task,revision):
    schemas={
      'docx_table':{'summary.json':{'measured_count':'integer','missing_count':'integer','mean_activity':'number','unit':'string'}},
      'research_metadata':{'reference.json':{'title':'string','year':'integer','pmid':'string','doi':'string','url':'string','verification_scope':'string'}},
      'research_mismatch':{'citation_check.json':{'source_exists':'boolean','claim_supported':'boolean','status':'string','source_id':'string','explanation':'string'}},
      'gpu_header':{'header.json':{'magic':'string','version':'integer','header_size':'integer','payload_size':'integer','payload_offset':'integer','crc32_hex':'string','crc_valid':'boolean','synthetic':'boolean'}},
    }
    result={'schemaVersion':1,'outputs':[]}
    for filename in task['expected_outputs']:
        item={'path':'outputs/'+filename}
        if task['id']=='docx_tickets':item['textIncludes']=['Подпись','Дата']
        if task['id']=='docx_table' and filename=='assay.docx':item['textIncludes']=['НЕТ ДАННЫХ','0.00']
        spec=schemas.get(task['id'],{}).get(filename)
        if spec:
            props={key:{'type':kind} for key,kind in spec.items()}
            if task['id']=='gpu_header':props['crc32_hex']['pattern']='^[0-9a-f]{8}$'
            # Only public names, types and lexical format; never expected values.
            item['json']={'type':'object','required':list(spec),'additionalProperties':False,'properties':props}
        result['outputs'].append(item)
    return result
def compose_profile(args,run,workspace,install):
    """Inspect actual native composition with no provider key before execution."""
    if getattr(args,'synthetic_fixture',False):
        # Internal test harness only; never exposed as a CLI flag.
        value={'entries':json.loads((run/'home/cordis.patch.yml').read_text(encoding='utf-8'))+json.loads((run/'overlay.json').read_text(encoding='utf-8')),
               'provenance':{'qualification':'synthetic-fixture-not-native'}}
        write(run/'composed-config.json',value)
    else:
        script=HERE.parent.parent/'scripts/runtime/profile.mjs'
        if not script.is_file():raise ValueError('Native profile composer is missing; no model run allowed')
        deployment=deployment_settings(install)
        node=deployment.get('nodePath') or shutil.which('node')
        if not node:raise ValueError('Native profile composition requires Node')
        environment=process_environment('controller',home=run/'home')
        environment['DSH_HOME']=str(run/'home')
        result=run_owned([str(node),str(script),'compose','--install-root',str(install),
                          '--home',str(run/'home'),'--profile','headless',
                          '--patch',str(run/'overlay.json'),'--output',str(run/'composed-config.json')],
                         stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=45,env=environment)
        (run/'compose.stdout.log').write_bytes(result.stdout)
        (run/'compose.stderr.log').write_bytes(result.stderr)
        if result.returncode:raise ValueError('Native profile composition failed; no model run allowed')
        value=json.loads((run/'composed-config.json').read_text(encoding='utf-8'))
    if not isinstance(value,dict) or not isinstance(value.get('entries'),list) or not value['entries']:
        raise ValueError('Native composed config is missing explicit plugin entries')
    validate_config(value['entries'],writable_roots=[run,workspace],resource_roots=[install],label='native-composed')
    return {'composed_sha256':sha(run/'composed-config.json'),'provenance':value.get('provenance',{}),
            'synthetic_fixture':bool(getattr(args,'synthetic_fixture',False))}
def execute(task,args,envspec):
    run=args.runs_root/args.phase/task['id']
    workspace=SHORT/args.phase/task['id']
    prepared=load_prepared_profile(getattr(args,'isolated_profile',None),run=run,workspace=workspace,install=INSTALL)
    budget_policy=read_policy(args.budget_policy)
    resource_roots=[INSTALL]
    if getattr(args,'synthetic_fixture',False):resource_roots.append(Path(sys.executable).parent)
    validate_config(envspec,writable_roots=[run,workspace],resource_roots=resource_roots,label='runtime')
    run.mkdir(parents=True,exist_ok=False)
    materializer=module('materializer_'+task['id'],args.suite/'materialize_task.py');materializer.materialize(task['id'],workspace)
    # Prepared instruction providers stop at this task-local boundary.
    (workspace/'.gm-eval-root').write_text('Isolated evaluation workspace\n',encoding='utf-8')
    home=run/'home';home.mkdir()
    (home/'AGENTS.md').write_text(prepared['instructions'],encoding='utf-8')
    write(home/'cordis.patch.yml',prepared['patch'])
    profile=home/'profiles/headless';profile.mkdir(parents=True)
    write(profile/'package.json',prepared['package'])
    link_directory(runtime_modules(INSTALL),profile/'node_modules')
    link_directory(workspace,run/'workspace')
    memory_seed=prepare_empty_memory(home)
    write(home/'workbench.json',{'projectPath':str(workspace),'roots':[{'path':str(workspace/'inputs'),'project':str(workspace)}],'enableIndex':False})
    contract=public_contract(task,args.suite.name);write(run/'public-contract.json',contract)
    overlay=[{'id':'gm-local-skills','config':{'providerName':'ghostmetal-local','includeDefaultRoots':False,'customSkillDirs':[str(INSTALL/'skills')]}},
      {'id':'ghostmetal-memory','config':{'databasePath':str(home/'memory/memory.sqlite'),'memoryProvider':'ghostmetal','memoryModel':'qwen-3.8-next','maxRetrieved':6,'maxContextChars':5000,'timeoutMs':45000}},
      {'id':'ghostmetal-workbench','config':{'dataDir':str(home/'workbench'),'configPath':str(home/'workbench.json'),'memoryPath':str(home/'memory/memory.sqlite')}},
      {'id':'ghostmetal-assurance','config':{'mode':'active','stateDir':str(run/'assurance'),'traceDir':str(run/'trace'),'evidenceRoot':str(run),'validationRoot':str(run/'validation'),'strictTrace':True,'terraphim':{'enabled':True,'allowedRoots':[str(workspace)],'defaultPaths':[str(workspace)]}}}]
    quality_in_profile='@ghostmetal/quality-control' in json.loads((profile/'package.json').read_text(encoding='utf-8')).get('dsh',{}).get('profile',{}).get('bundles',[])
    if args.quality:
      quality_config={'runtime':envspec,'stateDir':str(run/'quality'),'contractFile':str(run/'public-contract.json'),'contractSha256':sha(run/'public-contract.json'),'maxRepairAttempts':2,'configureShell':True,'forbidRuntimeInstalls':True}
      overlay.append({'id':'ghostmetal-quality','config':quality_config} if quality_in_profile else {'insert':[{'id':'ghostmetal-quality','name':str(args.quality_module/'index.js'),'config':quality_config}]})
    elif quality_in_profile:overlay.append({'id':'ghostmetal-quality','disabled':True})
    validate_config(overlay,writable_roots=[run,workspace],resource_roots=resource_roots,label='overlay')
    write(run/'overlay.json',overlay)
    meta={'task':task['id'],'domain':task['domain'],'holdout':task['holdout'],'synthetic':True,'phase':args.phase,'status':'running','quality_enabled':args.quality,'workspace':str(workspace),'configuration_source':str(args.snapshot),'suite':str(args.suite),'evaluator_sha256':sha(args.suite/'evaluate.py'),'oracle_sha256':sha(args.suite/'private/oracles.json'),'public_contract_sha256':sha(run/'public-contract.json'),'configuration_hashes':{name:sha(run/name) for name in ['overlay.json','public-contract.json']},'quality_module_sha256':sha(args.quality_module/'index.js') if args.quality else None,'runtime_manifest_sha256':sha(args.runtime.parent/'file-manifest.json'),'started_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'timeout_seconds':args.timeout,'runtime':envspec}
    meta.update(memory_seed=memory_seed,process_environment_policy='role-allowlist-v2-private-temp',os_sandbox=False,
                prepared_profile={'source':prepared['source'],'input_sha256':prepared['input_sha256']},
                configuration_source=prepared['source'])
    write(run/'meta.json',meta)
    deployment=deployment_settings(INSTALL);start=time.monotonic();proc=None;admission=None
    try:
      meta['profile_admission']=compose_profile(args,run,workspace,INSTALL)
      composed=json.loads((run/'composed-config.json').read_text(encoding='utf-8'))
      harness_identity={key:meta.get(key) for key in ('profile_admission','prepared_profile','configuration_hashes','quality_module_sha256','runtime_manifest_sha256')}
      harness_identity['materializer_sha256']=sha(args.suite/'materialize_task.py')
      if (INSTALL/'staging-receipt.json').is_file():harness_identity['staging_sha256']=sha(INSTALL/'staging-receipt.json')
      admission=RunAdmission(policy=budget_policy,ledger=args.budget_ledger,operation_id=args.phase+'/'+task['id'],
        identity_arguments={'task_prompt':(workspace/'TASK.txt').read_text(encoding='utf-8'),'input_root':workspace/'inputs',
          'harness_sha256':digest(canonical(harness_identity)),'evaluator_sha256':meta['evaluator_sha256'],
          'rubric_sha256':digest(canonical({'oracle':meta['oracle_sha256'],'contract':meta['public_contract_sha256']}))},
        composed_entries=composed['entries'])
      meta['run_identity']=admission.identity
      meta['budget']={'operation_id':admission.operation_id,'policy_sha256':sha(args.budget_policy),'state':'reserved'}
      write(run/'meta.json',meta)
      with (run/'stdout.jsonl').open('wb') as out,(run/'stderr.log').open('wb') as err:
        launch=broker_launch(INSTALL,deployment,run,workspace)
        admission.dispatch()
        proc=subprocess.Popen(launch['argv'],stdout=out,stderr=err,stdin=subprocess.PIPE if launch['input'] is not None else None,cwd=workspace,env=launch['env'],**process_options())
        try:
          proc.communicate(input=launch['input'],timeout=args.timeout);code=proc.returncode
        except subprocess.TimeoutExpired:stop_process_tree(proc);code=124
      meta.update(exit_code=code,elapsed_seconds=round(time.monotonic()-start,3),status='finished' if code==0 else 'timeout' if code==124 else 'execution_failed')
      env=process_environment('evaluator',home=home,python_libs=envspec['pythonLibs'])
      evaluation=run_owned([envspec['python'],'-X','utf8',str(args.suite/'evaluate.py'),'--task',task['id'],'--workspace',str(workspace),'--execute-code','--output',str(run/'evaluation.json')],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=60)
      (run/'evaluation.log').write_bytes(evaluation.stdout+b'\n'+evaluation.stderr)
      if (run/'evaluation.json').exists():meta['evaluation']=json.loads((run/'evaluation.json').read_text(encoding='utf-8'))
      else:meta['evaluation_error']=evaluation.returncode
      print(json.dumps({'task':task['id'],'status':meta['status'],'seconds':meta['elapsed_seconds'],'evaluation':meta.get('evaluation',{}).get('status')},ensure_ascii=False),flush=True)
    except BaseException as error:
      meta.update(status='runner_error',error=type(error).__name__+': '+str(error),elapsed_seconds=round(time.monotonic()-start,3))
      raise
    finally:
      if proc and proc.poll() is None:stop_process_tree(proc)
      if admission:
        meta['budget']['operation']=admission.finish()
        judgment=meta.get('evaluation',{}).get('status')
        status=('passed' if meta.get('status')=='finished' and judgment=='PASS' else
                'failed' if judgment=='FAIL' else 'timeout' if meta.get('status')=='timeout' else 'unknown')
        if (workspace/'outputs').is_dir():
          receipt=acceptance_receipt(admission.identity,workspace/'outputs',status=status,run_id=admission.operation_id)
          write(run/'acceptance-receipt.json',receipt)
          meta['acceptance_receipt_sha256']=sha(run/'acceptance-receipt.json')
      write(run/'meta.json',meta)
    return meta
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--phase',required=True)
    parser.add_argument('--install-root',type=Path,default=INSTALL)
    parser.add_argument('--runs-root',type=Path,default=HERE/'runs')
    parser.add_argument('--workspaces-root',type=Path,help='Explicit isolated task workspaces; native qualification requires the source .build tree')
    parser.add_argument('--suite',type=Path,default=HERE/'suite-v1.1')
    parser.add_argument('--snapshot',type=Path,default=HERE/'snapshot-before')
    parser.add_argument('--isolated-profile',type=Path,required=True)
    parser.add_argument('--budget-policy',type=Path,required=True,help='Explicit immutable run limits and per-run reservations')
    parser.add_argument('--budget-ledger',type=Path,required=True,help='Shared controller-owned SQLite ledger across phases')
    parser.add_argument('--runtime',type=Path,default=HERE/'runtime/runtime-env.json')
    parser.add_argument('--quality-module',type=Path,default=HERE/'staging/quality')
    parser.add_argument('--workers',type=int,default=2)
    parser.add_argument('--timeout',type=int,default=120)
    parser.add_argument('--only',nargs='*')
    parser.add_argument('--no-quality',dest='quality',action='store_false')
    parser.set_defaults(quality=True)
    args=parser.parse_args()
    read_policy(args.budget_policy)
    INSTALL=args.install_root.resolve()
    if args.workspaces_root:SHORT=args.workspaces_root.resolve()
    args.runs_root=args.runs_root.resolve()
    if not args.phase.replace('-','').replace('_','').isalnum():raise SystemExit('Unsafe phase name')
    if not 1<=args.workers<=2:raise SystemExit('Workers must be 1 or 2 on this qualified host')
    args.suite=args.suite.resolve();args.snapshot=args.snapshot.resolve();args.quality_module=args.quality_module.resolve()
    expected='7f00443e75e76e7a95b9c55170f2e307e050e1996ed611c191c4e0bb19f0f7e8'
    if sha(args.suite/'evaluate.py')!=expected:raise SystemExit('Evaluator changed; refusing unqualified comparison')
    envspec=json.loads(args.runtime.read_text(encoding='utf-8'))
    tasks=json.loads((args.suite/'tasks.json').read_text(encoding='utf-8'))['tasks'];tasks=[t for t in tasks if not args.only or t['id'] in args.only]
    if not (INSTALL/'staging-receipt.json').is_file():raise SystemExit('Only an explicitly staged candidate install may run controlled evals')
    for task in tasks:
      run=args.runs_root/args.phase/task['id'];workspace=SHORT/args.phase/task['id']
      load_prepared_profile(args.isolated_profile,run=run,workspace=workspace,install=INSTALL)
      validate_config(envspec,writable_roots=[run,workspace],resource_roots=[INSTALL],label='runtime')
    results=[]
    with exclusive_runner():
      preflight=run_owned([envspec['python'],envspec['preflight'],'--repair'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',env=process_environment('preflight',home=args.runs_root/args.phase/'preflight-home'),timeout=30)
      if preflight.returncode:raise SystemExit('Runtime preflight failed before any model call: '+preflight.stdout[-1000:])
      write(args.runs_root/args.phase/'runtime-preflight.json',json.loads(preflight.stdout))
      with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures={pool.submit(execute,t,args,envspec):t['id'] for t in tasks}
        for future in concurrent.futures.as_completed(futures):
          try:results.append(future.result())
          except Exception as error:results.append({'task':futures[future],'status':'runner_error','error':str(error)});print(json.dumps(results[-1]),flush=True)
          write(args.runs_root/args.phase/'summary.json',results)
    raise SystemExit(0 if all(r.get('status')=='finished' for r in results) else 1)
