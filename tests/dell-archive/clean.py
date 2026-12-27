"""One-off Dell TEST 1.1.4 incident archive and fresh 1.1.8 Setup."""
import contextlib,ctypes,hashlib,json,os,re,shutil,stat,subprocess,sys,uuid,zipfile
from pathlib import Path
import space,source
from database import must,save,record,checksum,Pilot,DB,PROJECT,VOLUME
COMMIT='449e52eb640a431b81b3cd080966cfd0145bb1f5'
PUBLISHER='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6'
UPDATE='d978e84f7f38362b02b2bf833c4987bb98ff48677bd098037aa1320c1a36b2f7'
MEDIA='6f2dfef8da475157d602fea2d9c0d5b78442e674c9a6db7c261978662a27a543'
EXE='ARS-Distributor-Setup.exe'
YES='CLEAN DELL TEST'
stage='Windows and Dell TEST account'
def step(s):
    global stage
    stage=s
    print('> '+s,flush=True)
def plain(p,folder=False,cloud=False,shared=False):
    must(p.is_absolute() and '..' not in p.parts and (os.name!='nt' or re.fullmatch('[a-zA-Z]:',p.drive)),'A local absolute path is required.')
    for i,q in enumerate([p,*p.parents]):
        s=q.lstat()
        tag=getattr(s,'st_reparse_tag',0)
        allowed=cloud and (folder or i) and (tag & 0xffff0fff)==0x9000001a
        must(not stat.S_ISLNK(s.st_mode) and (allowed or not (getattr(s,'st_file_attributes',0)&1024)),'Unexpected linked folder or file.')
        if i or folder:must(stat.S_ISDIR(s.st_mode),'A required folder is missing.')
        else:must(stat.S_ISREG(s.st_mode) and s.st_size>0 and (shared or s.st_nlink==1),'Unexpected ERP file type or link.')
    return p
def raw(p,limit=1048576,cloud=False):
    st=plain(p,cloud=cloud).stat()
    must(st.st_size<=limit,'Unexpected file size.')
    with p.open('rb') as f:b=f.read(limit+1)
    must(len(b)==st.st_size and os.path.samestat(st,p.stat()) and p.stat().st_mtime_ns==st.st_mtime_ns,'A file changed during verification.')
    return b
def data(p):
    return json.loads(raw(p).decode('utf-8-sig'))
def digest(b):return hashlib.sha256(b).hexdigest()
def run(args,env=None,timeout=90):
    r=subprocess.run(list(map(str,args)),env=env,timeout=timeout,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    must(r.returncode==0,'Windows could not complete this check. Keep the original files and archive.')
    return r.stdout.decode('utf-8-sig').strip()

@contextlib.contextmanager
def exclusive():
    k=ctypes.WinDLL('kernel32',use_last_error=True)
    H=ctypes.c_void_p
    k.CreateMutexW.argtypes=[H,ctypes.c_int,ctypes.c_wchar_p]
    k.CreateMutexW.restype=H
    k.WaitForSingleObject.argtypes=[H,ctypes.c_uint32]
    k.WaitForSingleObject.restype=ctypes.c_uint32
    k.ReleaseMutex.argtypes=k.CloseHandle.argtypes=[H]
    stack=[]
    try:
        for suffix in ('FreshSetup','POSLauncher','MaintenanceWindow','POSDesktopWindow'):
            h=k.CreateMutexW(None,0,'Local\\ARSDistributor'+suffix)
            must(h,'Unable to check the desktop session.')
            result=k.WaitForSingleObject(h,0)
            if result not in (0,128):
                k.CloseHandle(h)
                raise ValueError('Close ERP, Setup and Maintenance Center normally, then try again.')
            stack.append(h)
            must(result==0,'An earlier desktop process was interrupted. Close ERP and retry.')
        yield
    finally:
        for h in reversed(stack):
            k.ReleaseMutex(h);k.CloseHandle(h)

def observed(ps,project,state,pid):
    script=r"""
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$busy=@([System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object {$_.Port -eq 3000}).Count -gt 0
foreach($proc in @(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='wscript.exe' OR Name='cscript.exe' OR Name='powershell.exe' OR Name='pwsh.exe' OR Name='ARS-Distributor-Setup.exe'")){
 if ($proc.ProcessId -eq $PID) {continue}
 $cmd=[string]$proc.CommandLine
 if ($proc.Name -eq 'ARS-Distributor-Setup.exe' -or ($proc.Name -eq 'node.exe' -and $proc.ProcessId -eq [int]$env:OLD_ARS_PID) -or $cmd.IndexOf($env:OLD_ARS_PROJECT,[StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd.IndexOf($env:OLD_ARS_STATE,[StringComparison]::OrdinalIgnoreCase) -ge 0) {$busy=$true}
}
@{sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;desktop=[Environment]::GetFolderPath('DesktopDirectory');programs=[Environment]::GetFolderPath('Programs');local=[Environment]::GetFolderPath('LocalApplicationData');busy=$busy} | ConvertTo-Json -Compress
"""
    env={**os.environ,'OLD_ARS_PROJECT':str(project),'OLD_ARS_STATE':str(state),'OLD_ARS_PID':str(pid)}
    info=json.loads(run([ps,'-NoLogo','-NonInteractive','-NoProfile','-Command',script],env))
    must(info['busy'] is False,'Close ARS, Setup and Maintenance Center normally. Another app may also be using port 3000.')
    must(re.fullmatch('S-1-[0-9-]+',info['sid']),'Unexpected Windows account.')
    return info
def protect(folder,sid,system):
    folder.mkdir()
    acl=plain(system/'icacls.exe',shared=True)
    res=subprocess.run([str(acl),str(folder),'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30)
    must(res.returncode==0,'Could not restrict access to the backup folder.')
    plain(folder,True)

def program_layout(local,project):
    """Observe the registered tree and the default slot independently. Neither is a move target."""
    default=local/'ARS Distributor'
    must(project==default or (project.parent==local and re.fullmatch('ARS-Retry-[0-9a-f]{8}',project.name)),
         'Expected a registered default or retry installation in the Dell TEST profile.')
    def identity(p):
        st=plain(p,True).stat()
        must(st.st_ino,'Cannot identify an installation directory.')
        return st.st_dev,st.st_ino
    registered=identity(project)
    if project==default:return registered,registered
    try:default.lstat()
    except FileNotFoundError:return registered,None
    other=identity(default)
    must(other!=registered,'The registered and default directories must be separate.')
    return registered,other

def snapshot(local,observe):
    state=plain(local/'RS Nextward'/'ARS Distributor',True)
    rt=plain(state/'runtime',True)
    ctl=plain(state/'desktop-control',True)
    rpath=state/'runtime-registration.json'
    r=data(rpath)
    project=Path(r['project'])
    layout=program_layout(local,project)
    must(r['schema']==1 and r['kind']=='windows-fresh-runtime-registration' and r['originalConfigurationRetained'] is True and r['activationAllowed'] is False and Path(r['runtime'])==rt,'Expected the original permanent Dell runtime.')
    bind=ctl/'database-binding.json'
    ident=state/'installation-identity.json'
    desktop=state/'desktop-registration.json'
    loss=rt/'.ars-writer-loss.json'
    meta=project/'package.json'
    manifest=project/'PILOT-FILES.json'
    cfg=rt/'.env.local'
    must(data(meta)['version']=='1.1.4','Expected the registered 1.1.4 base on Dell TEST.')
    must(r['databaseBindingDigest']==digest(raw(bind)) and r['installationIdentityDigest']==digest(raw(ident)),'Installation registration changed.')
    x=data(loss)
    must(x['schema']==1 and x['reason'] in ('writer-lease-lost','interrupted-write') and x['reconciliationRequired'] is True and type(x['pid'])==int and x['pid']>0,'Expected this Dell recovery incident.')
    for name in ('installed-update-pending.json','maintenance.json','maintenance-shutdown.json','maintenance-hold.json','repair-interrupted.json','runtime-activation-interrupted.json','cloud-recovery-pending.json'):
        must(not os.path.lexists(ctl/name),'Another update or maintenance action is pending.')
    journal=state.parent/'ARS-setup-checkpoints'
    if journal.exists():
        for f in plain(journal,True).glob('*-database-ready.json'):
            if re.fullmatch(r'[a-f0-9]{32}-database-ready\.json',f.name):
                must((journal/(f.name[:32]+'-completed.json')).is_file(),'An older Setup attempt has not finished.')
    b=data(bind)
    must(b['schema']==1 and b['activationAllowed'] is False and b['context'] in ('desktop-linux','default') and b['endpoint'] in ('npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine') and b['project']==PROJECT and b['volume']==VOLUME and b['database']==DB and str(b['port'])=='5433' and re.fullmatch('[0-9]{1,20}',str(b['systemIdentifier'])) and re.fullmatch('[0-9]{1,10}',str(b['databaseOid'])),'Only the locally registered Dell pilot database is eligible.')
    lines=raw(cfg).decode('utf-8-sig').splitlines()
    def setting(k):
        vals=[ln[len(k)+1:] for ln in lines if ln.startswith(k+'=')]
        must(len(vals)==1,'Expected the original local pilot configuration.')
        return vals[0]
    pw=setting('ARS_WINDOWS_DB_PASSWORD')
    must(setting('ARS_WINDOWS_PILOT')=='1' and re.fullmatch('[a-f0-9]{96}',pw) and setting('DATABASE_URL')=='postgresql://ars:'+pw+'@127.0.0.1:5433/'+DB,'The test database configuration differs.')
    user=observe(project,state,x['pid'])
    must(Path(user['local'])==local and user['sid']==r['desktopSid'],'Windows user does not match registration.')
    d,i=data(desktop),data(ident)
    for rec,kind in [(i,'windows-installation-identity-observation'),(d,'windows-desktop-registration-observation')]:
        must(rec['schema']==1 and rec['kind']==kind and Path(rec['installation'])==project and rec['desktopSid']==user['sid'],'Registration belongs to another installation or Windows user.')
    must(i['packageManifestDigest'].lower()==checksum(plain(manifest)),'Original package identity changed.')
    files={Path(k):v for k,v in d['files'].items()}
    desk,progs=Path(user['desktop']),Path(user['programs'])
    links=[desk/'ARS Distributor.lnk',progs/'ARS Distributor.lnk',progs/'RS Nextward Maintenance Center.lnk']
    must(len(files)==3 and set(files)==set(links),'Desktop registration differs.')
    hashes={p:checksum(plain(p)) for p in (rpath,bind,ident,desktop,loss,meta,manifest,cfg,state/'release-signing-public.pem')}
    for n,p in enumerate(links):
        e=files[p]
        launcher='Maintenance-ARS-Distributor.vbs' if n==2 else 'Launch-Hardware-POS.vbs'
        hashes[p]=digest(raw(p,65536,cloud=n==0))
        must(Path(e['workingDirectory'])==project and Path(e['launcher'])==project/launcher and hashes[p]==e['sha256'].lower(),'A shortcut changed since installation. No shortcuts replaced.')
    must(program_layout(local,project)==layout,'Installation paths changed during registration checks.')
    return dict(state=state,project=project,layout=layout,links=links,binding=b,sid=user['sid'],hashes=hashes)

def verify_update(local,state,node):
    signed=local/('ARS-1.1.8-Signed-TEST-'+COMMIT[:12])
    d=signed/'windows'
    r=data(signed/'release-record.json')
    must(r['version']=='1.1.8' and r['commit']==COMMIT and r['published'] is False and r['liveUpdatesApproved'] is False and r['platforms']==['windows'],'Expected the local Dell TEST 1.1.8 signing result.')
    key=state/'release-signing-public.pem'
    man=d/'manifest.json'
    sig=d/'manifest.sig'
    m=data(man)
    must((m['platform'],m['product'],m['version'],m['commit'],m['sha256'])==('windows','ARS Distributor','1.1.8',COMMIT,UPDATE),'Signed Windows version or CI build differs.')
    must(checksum(plain(d/'release.zip'))==UPDATE,'Local release archive differs from CI 3700.')
    script="""
const crypto=require('node:crypto'),fs=require('node:fs');
const [key,manifest,sig,pin]=process.argv.slice(1);
const pk=crypto.createPublicKey(fs.readFileSync(key));
const [a,b]=process.versions.node.split('.').map(Number);
if(!((a===22&&b>=12)||a===24))process.exit(1);
if (crypto.createHash('sha256').update(pk.export({format:'der',type:'spki'})).digest('hex')!==pin) process.exit(2);
if (!crypto.verify('sha256',fs.readFileSync(manifest),pk,fs.readFileSync(sig))) process.exit(3);
console.log('verified');
"""
    must(raw(key).strip().startswith(b'-----BEGIN PUBLIC KEY-----') and len(raw(sig,16384))>0 and run([node,'-e',script,key,man,sig,PUBLISHER])=='verified','Installed publisher or signed update could not be verified.')
def media(folder,bundle):
    exe=folder/EXE
    with zipfile.ZipFile(bundle) as z:
        must(z.namelist().count(EXE)==1 and z.getinfo(EXE).file_size==112576000,'Unexpected CI media size.')
        save(exe,z.read(EXE))
    check_media(exe)
    run([exe,'--verify-payload'],timeout=240)
    return exe
def check_media(exe):
    must(checksum(plain(exe))==MEDIA,'Windows Setup differs from CI 3700.')
def plan(old,folder):
    pairs=[]
    for n,p in enumerate(old['links']):
        dest=folder/('original-link-'+str(n)+'.disabled')
        if p.stat().st_dev!=folder.stat().st_dev:
            dest=p.with_name(p.name+'.'+folder.name+'.disabled')
        pairs.append((p,dest))
    pairs.append((old['state'],folder/'old-registration'))
    return pairs
def relocate(pairs,moved):
    for p,q in pairs:
        must(not os.path.lexists(q),'Archive location is already occupied.')
        p.rename(q)
        moved.append((p,q))
def reverse(moved):
    for p,q in reversed(moved):
        must(not os.path.lexists(p),'Cannot restore over another file. Keep the private archive.')
        q.rename(p)
def verify_moved(old,pairs):
    project=old['project']
    must(program_layout(project.parent,project)==old['layout'],'A retained program folder changed during archiving.')
    for p,q in pairs:
        must(not os.path.lexists(p),'An original path was recreated during the move.')
    for p,h in old['hashes'].items():
        if p.parent==project:
            must(checksum(plain(p))==h,'Retained program identity changed.')
            continue
        a,b=next((x,y) for x,y in pairs if p==x or x in p.parents)
        target=b if a==p else b/p.relative_to(a)
        must(checksum(plain(target,cloud=a==old['links'][0]))==h,'Archived registration or recovery evidence changed.')
def transition(pilot,old,folder,exe,review,reply,plan_space):
    moved=[]
    try:
        step('Stop only the verified Dell TEST database, then restore and compare a private backup')
        pilot.backup(folder,plan_space.check)
        plan_space.check()
        pairs=plan(old,folder)
        for n,src in enumerate(old['links']):
            save(folder/('shortcut-'+str(n)+'.bin'),raw(src,65536,cloud=n==0))
        record(folder/'archive-plan.json',{'pairs':[[str(a),str(b)] for a,b in pairs],'ci':3700,'release':COMMIT,'setupSha256':MEDIA,'incidentSha256':old['hashes'][old['state']/'runtime'/'.ars-writer-loss.json']})
        print('BACKUP VERIFIED - restored cluster identity and row counts match for',pilot.inventory['tables'],'public tables.')
        print('Private archive (unencrypted). Keep it safe and do not share it.\n'+str(folder))
        print('DELL TEST ONLY. This will archive the registration, recovery evidence and shortcuts.')
        print('Both existing program locations are left alone. Do not launch any previous program.')
        print('It will REMOVE the old Dell TEST PostgreSQL container and its original data volume.')
        print('Two backup copies remain. Fresh Setup starts empty. Old invoices, accounts and settings will not appear.')
        print('If this is a business PC, press Enter to cancel. Keep this window open until finished.')
        plan_space.instructions()
        step('Local reset decision')
        answer=reply('Type CLEAN DELL TEST to proceed, or press Enter to cancel > ')
        if answer!=YES:
            print('Cancelled. No reset requested. Keeping the private backup.')
            return False
        step('Recheck the Dell installation, database and Setup before archiving')
        must(review()==old,'Installation or incident changed. No reset.')
        check_media(exe)
        plan_space.check()
        pilot.validate()
        step('Archive only the verified original paths')
        relocate(pairs,moved)
        verify_moved(old,pairs)
        record(folder/'files-archived.json',{'archived':True})
        step('Final database check and retirement of the old Dell TEST volume')
        def final_check():
            # Called after the last cold-copy comparison, before the first removal.
            verify_moved(old,pairs)
            check_media(exe)
            plan_space.check()
        pilot.retire(answer,final_check)
        record(folder/'reset-completed.json',{'reset':True,'setupStarted':False})
        return True
    finally:
        if not pilot.retiring:
            try:
                if moved:reverse(moved)
            finally:
                if pilot.stopped:
                    pilot.resume_original()
                    print('Original database restart requested. The recovery record is retained.')
def main():
    print('ARS 1.1.8 | Dell TEST | New D: folder and optional clean install R3 | CI 3700')
    print('Only for the disposable Dell TEST installation. Never use on a business PC.')
    must(sys.platform=='win32' and sys.version_info>=(3,11) and len(sys.argv)==1 and sys.stdin.isatty(),'Use Start-Dell-R3.cmd in an interactive Windows session with Python 3.11 or newer.')
    profile=plain(Path(os.environ['USERPROFILE']),True)
    local=plain(Path(os.environ['LOCALAPPDATA']),True)
    must(profile.name.upper()=='DELL' and local==profile/'AppData'/'Local','Only the Dell TEST Windows profile is allowed.')
    must(not any(os.environ.get(k) for k in ('ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','COMPOSE_FILE','COMPOSE_PROJECT_NAME','ARS_WINDOWS_POSTGRES_IMAGE','NODE_OPTIONS','NODE_PATH')),'Use a normal Dell desktop session without runtime or Docker overrides.')
    system=Path(os.environ['SystemRoot'])/'System32'
    step('Check free space before touching the ERP or Docker')
    drive=space.SpacePlan(system,local,plain)
    if not drive.initial():
        print('SPACE - The D: plan does not fit yet, even before including the database backup.')
        print('Nothing changed. Move personal files if needed. Keep ERP, Docker and all backups intact.')
        return
    print('Checking the local installation and database size. No reset or backup requested yet.')
    ps=plain(system/'WindowsPowerShell'/'v1.0'/'powershell.exe',shared=True)
    programs=Path(os.environ.get('ProgramW6432',os.environ['ProgramFiles']))
    node=plain(programs/'nodejs'/'node.exe',shared=True)
    docker=plain(programs/'Docker'/'Docker'/'resources'/'bin'/'docker.exe',shared=True)
    must(shutil.which('npm.cmd') and Path(shutil.which('docker.exe') or '')==docker and Path(shutil.which('node.exe') or '')==node,'Open from the normal Windows desktop with Docker Desktop, Node and npm available.')
    pilot=None
    def review():return snapshot(local,lambda *args:observed(ps,*args))
    try:
        with exclusive():
            step('Dell TEST registration, incident, shortcuts and local database binding')
            old=review()
            print('PASS - Registered '+('retry' if old['project']!=local/'ARS Distributor' else 'default')+' installation verified. Existing program folders will stay in place.')
            step('Confirm the existing signed update and publisher with the public key')
            verify_update(local,old['state'],node)
            step('Check local PostgreSQL identity and estimate archive size')
            b=old['binding']
            pilot=Pilot(docker,b['context'],b['endpoint'])
            pilot.begin(b)
            estimate=pilot.estimate()
            if not drive.choose(estimate):
                print('No backup or reset requested. Keep all files and Docker volumes.')
                return
            print('PASS - Dell registration, signed update, database and drive checks. Nothing reset.')
            print('Optional backup. This creates the private D: folder, temporarily stops the old Dell database and creates two private local copies.')
            print('A separate confirmation is required to remove the old TEST database.')
            if input('Type BACKUP to continue or press Enter to finish the check without changes > ')!='BACKUP':
                print('Check complete. No backup or reset requested.')
                return
            step('Verify the locally downloaded CI 3700 Setup')
            bundle=source.find(profile)
            if not bundle:
                print('Cancelled. No archive or reset requested.')
                return
            drive.check(space.EXESIZE+estimate)
            folder=old['state'].parent/('Dell-Test-Archive-'+uuid.uuid4().hex[:16])
            protect(folder,old['sid'],system)
            step('Prepare a new private D: parent before stopping the database')
            drive.prepare(lambda parent:protect(parent,old['sid'],system))
            print('Keep this private folder on the Dell. Do not share it.')
            print(str(folder))
            step('Verify the CI 3700 Setup payload')
            with bundle:exe=media(folder,bundle)
            print('PASS - Signed update and original CI Setup verified.')
            drive.check(estimate)
            must(review()==old,'The registered ERP changed during the check.')
            print('Keep Docker Desktop running. Do not reopen ARS until Setup finishes.')
            if not transition(pilot,old,folder,exe,review,input,drive):return
        step('Open fresh 1.1.8 Windows TEST Setup')
        check_media(exe)
        drive.check()
        subprocess.Popen([str(exe)],cwd=folder,close_fds=True)
        print('SETUP OPEN REQUESTED - finish the 1.1.8 wizard. Installation is not confirmed yet.')
        drive.instructions()
        print('Keep the private folder above.')
    except BaseException:
        if pilot:
            print('Database stage - '+pilot.stage)
            if pilot.retiring:
                print('Reset started. Do not rerun the helper. Keep the verified archive for review.')
            elif pilot.stopped:
                print('The original database may still be stopped. No volume removal requested.')
            else:print('No original container or volume removal requested.')
        raise
if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as e:
        import traceback
        ref=traceback.extract_tb(e.__traceback__)
        code='/'.join(str(t.lineno) for t in ref if t.filename.endswith(('__main__.py','database.py','space.py','source.py','clean.py')))
        print('\nSTOP - '+stage)
        print('STOP - '+type(e).__name__+' at '+code+' (Windows code '+str(getattr(e,'winerror',None) or 0)+')')
        if type(e) is ValueError:print('STOP - '+str(e))
        print('Keep all files and Docker volumes. Share only STOP lines. Never send keys, backups or account details.')
        raise SystemExit(1)
