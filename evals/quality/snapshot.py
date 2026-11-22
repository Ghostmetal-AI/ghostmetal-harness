"""Bounded file snapshot/restore for the deployed GhostMetal installation."""
import argparse, datetime, hashlib, json, os, re, shutil, sqlite3, subprocess, sys, tempfile, uuid
from pathlib import Path

HERE=Path(__file__).resolve().parent
INSTALL=HERE.parent.parent
WORKSPACE=INSTALL/'workspace'
ROOTS={'install':INSTALL,'workspace':WORKSPACE}
SKIP={'node_modules','.git','__pycache__','.venv','cache','sessions','attachments','models','deps','decks','outputs','renders','contact_sheets','secrets'}
def longpath(p):
    p=Path(p).absolute()
    return Path('\\\\?\\'+str(p)) if os.name=='nt' and not str(p).startswith('\\\\?\\') else p
def digest(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def inside(root, relative):
    candidate=(root/relative).resolve()
    if not candidate.is_relative_to(root.resolve()): raise ValueError('Path escapes root: '+str(relative))
    return longpath(candidate)
def files(root):
    for directory, dirs, names in os.walk(root,followlinks=False):
        dirs[:]=[d for d in dirs if d not in SKIP and not (Path(directory)/d).is_symlink() and not os.path.isjunction(Path(directory)/d)]
        for name in names:
            p=Path(directory)/name
            if p.is_symlink() or name.startswith('.env') or re.search(r'(^|[._-])(secrets?|credentials?|auth|tokens?|passwords?)([._-]|$)',name,re.I): continue
            if p.suffix in {'.sqlite','.db'} or p.name.endswith(('-wal','-shm')): continue
            yield p
def create(destination):
    destination=longpath(destination)
    destination.mkdir(parents=True,exist_ok=False)
    selected=[]
    for relative in ['plugins','skills','home-gm/profiles']:
        selected += [('install',p) for p in files(INSTALL/relative)]
    for relative in ['deployment.json','model-catalog.json','Run-HarnessTask.ps1','Set-HarnessEnvironment.ps1','Start-Harness.ps1','Stop-Harness.ps1','home-gm/AGENTS.md','home-gm/cordis.patch.yml','home-gm/workbench.json']:
        p=INSTALL/relative
        if p.is_file(): selected.append(('install',p))
    for relative in ['agents','hooks']:
        selected += [('workspace',p) for p in files(WORKSPACE/relative)]
    manifest={'schema':1,'created_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'roots':{k:str(v) for k,v in ROOTS.items()},'files':[],'databases':[],'runtime':[],'excluded':['plaintext credentials','secrets','sessions','attachments','dependency contents','logs','model caches','generated decks/outputs/renders']}
    for key,path in selected:
        relative=path.relative_to(ROOTS[key])
        content=path.read_bytes()
        hash_=hashlib.sha256(content).hexdigest()
        out=destination/'files'/key/relative
        out.parent.mkdir(parents=True,exist_ok=True); out.write_bytes(content)
        manifest['files'].append({'root':key,'relative':relative.as_posix(),'sha256':hash_,'bytes':len(content)})
    db_roots=[INSTALL/'home-gm/memory',INSTALL/'home-gm/workbench']
    for db_root in db_roots:
        if not db_root.exists(): continue
        for source in db_root.rglob('*.sqlite'):
            relative=source.relative_to(INSTALL)
            out=destination/'databases'/relative
            out.parent.mkdir(parents=True,exist_ok=True)
            src=sqlite3.connect(source.as_uri()+'?mode=ro',uri=True,timeout=30)
            dst=sqlite3.connect(out)
            try:
                src.backup(dst)
                check=dst.execute('PRAGMA integrity_check').fetchone()[0]
                if check!='ok': raise ValueError('SQLite integrity failed '+str(relative))
            finally: src.close(); dst.close()
            manifest['databases'].append({'relative':relative.as_posix(),'sha256':digest(out),'integrity':'ok','restore_policy':'manual_only_to_avoid_losing_new_user_data'})
    for relative in ['runtime/node_modules/@deepseek-ai/dsh/package.json','runtime/node_modules/@deepseek-ai/dsh/lib/bin.js','desktop-gm/GhostMetal.exe','desktop-gm/resources/app.asar']:
        p=INSTALL/relative
        if p.is_file(): manifest['runtime'].append({'path':str(p),'sha256':digest(p),'bytes':p.stat().st_size})
    payload=json.dumps(manifest,ensure_ascii=False,indent=2)+'\n'
    (destination/'manifest.json').write_text(payload,encoding='utf-8',newline='\n')
    (destination/'manifest.sha256').write_text(digest(destination/'manifest.json')+'\n',encoding='ascii')
    verify(destination)
    print(json.dumps({'snapshot':str(destination),'files':len(manifest['files']),'bytes':sum(x['bytes'] for x in manifest['files']),'databases':len(manifest['databases'])},ensure_ascii=False))
def load(snapshot):
    expected=(snapshot/'manifest.sha256').read_text().strip()
    if digest(snapshot/'manifest.json')!=expected: raise ValueError('Manifest hash mismatch')
    return json.loads((snapshot/'manifest.json').read_text(encoding='utf-8'))
def verify(snapshot):
    m=load(snapshot)
    for item in m['files']:
        if digest(inside(snapshot/'files'/item['root'],item['relative']))!=item['sha256']: raise ValueError('Snapshot content hash mismatch')
    for item in m['databases']:
        if digest(inside(snapshot/'databases',item['relative']))!=item['sha256']: raise ValueError('Database snapshot hash mismatch')
    return m
def restore(snapshot, targets, changes=None, apply=False, targeted=False):
    m=verify(snapshot)
    changed=changes or {}
    index={(x['root'],x['relative']):x for x in m['files']}
    operations=[]
    for key,root in targets.items():
        for item in [i for i in m['files'] if i['root']==key]:
            change_key=key+'/'+item['relative']
            if targeted and change_key not in changed: continue
            target=inside(root,item['relative']); current=digest(target) if target.exists() else None
            if current==item['sha256']: continue
            if change_key not in changed or current!=changed[change_key]: raise ValueError('Refusing unexpected user change: '+str(target))
            operations.append(('restore',target,snapshot/'files'/key/item['relative'],current))
    for keypath,hash_ in changed.items():
        key,relative=keypath.split('/',1)
        if (key,relative) in index or key not in targets: continue
        target=inside(targets[key],relative)
        if target.exists():
            if not target.is_file() or digest(target)!=hash_: raise ValueError('Refusing changed new file: '+str(target))
            operations.append(('remove_file',target,None,hash_))
    if apply:
        for action,target,source,expected_current in operations:
            if (digest(target) if target.exists() else None)!=expected_current: raise ValueError('Concurrent change during rollback: '+str(target))
            if action=='restore':
                target.parent.mkdir(parents=True,exist_ok=True)
                fd,tmp_name=tempfile.mkstemp(prefix='.gm-restore-',suffix='.tmp',dir=target.parent)
                tmp=Path(tmp_name)
                try:
                    with os.fdopen(fd,'wb') as out, source.open('rb') as inp: shutil.copyfileobj(inp,out)
                    os.replace(tmp,target)
                finally:
                    if tmp.exists(): tmp.unlink()
            else: target.unlink()
    return [{'action':a,'path':str(t)} for a,t,_,_ in operations]
def drill(snapshot):
    snapshot=longpath(snapshot)
    m=verify(snapshot)
    target=longpath(HERE/('rollback-drill-'+uuid.uuid4().hex[:8]))
    target.mkdir(exist_ok=False)
    targets={k:target/k for k in m['roots']}
    for key,root in targets.items(): shutil.copytree(snapshot/'files'/key,root)
    victim=next(x for x in m['files'] if x['relative']=='home-gm/AGENTS.md')
    p=targets['install']/victim['relative']; p.write_text('CONTROLLED ROLLBACK DRILL',encoding='utf-8')
    added=targets['install']/'plugins/rollback-drill-marker.txt'; added.write_text('added',encoding='utf-8')
    changes={'install/'+victim['relative']:digest(p),'install/plugins/rollback-drill-marker.txt':digest(added)}
    plan=restore(snapshot,targets,changes,False)
    applied=restore(snapshot,targets,changes,True)
    assert not added.exists()
    for item in m['files']: assert digest(targets[item['root']]/item['relative'])==item['sha256']
    original=p.read_bytes(); p.unlink()
    try:
        restore(snapshot,targets,{},False)
        raise AssertionError('Unexpected deleted user file was not refused')
    except ValueError: pass
    finally: p.write_bytes(original)
    for db in m['databases']:
        source=snapshot/'databases'/db['relative']; out=target/'database-restore'/db['relative']
        out.parent.mkdir(parents=True,exist_ok=True); shutil.copyfile(source,out)
        conn=sqlite3.connect(out)
        try: assert conn.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
        finally: conn.close()
        assert digest(out)==db['sha256']
    result={'status':'passed','snapshot_verified':True,'modified_file_restored':True,'added_file_removed':True,'unauthorized_deletion_refused':True,'all_original_hashes_match':True,'restored_files_checked':len(m['files']),'sqlite_restores_checked':len(m['databases']),'plan':plan,'applied':applied,'scope':'isolated clone; live installation was not rolled back'}
    (HERE/'rollback-drill-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(result,ensure_ascii=False))
if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('action',choices=['create','verify','drill','restore']); p.add_argument('snapshot',type=Path); p.add_argument('--changes',type=Path); p.add_argument('--apply',action='store_true'); a=p.parse_args()
    if a.action=='create': create(a.snapshot)
    elif a.action=='verify': print(json.dumps({'verified':True,'files':len(verify(a.snapshot)['files'])}))
    elif a.action=='drill': drill(a.snapshot)
    else:
        if a.apply and os.name=='nt':
            running=subprocess.run(['powershell.exe','-NoProfile','-Command',"@(Get-Process -Name GhostMetal -ErrorAction SilentlyContinue).Count"],capture_output=True,text=True,check=True)
            if int(running.stdout.strip() or '0')>0: raise SystemExit('Close GhostMetal before applying rollback; dry-run remains available.')
        changes=json.loads(a.changes.read_text(encoding='utf-8')) if a.changes else {}
        print(json.dumps(restore(a.snapshot,ROOTS,changes,a.apply),ensure_ascii=False,indent=2))
