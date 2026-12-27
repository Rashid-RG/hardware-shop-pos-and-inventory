"""Fixtures only. Does not call main(), connect to Docker or install anything."""
import sys,tempfile,shutil,os,subprocess,json,zipfile
from pathlib import Path
from unittest.mock import patch
import clean as c
import check_space as disk
from database import DB,VOLUME,PROJECT,record,save,checksum
class Model:
    retiring=stopped=False
    inventory={'tables':2}
    def backup(self,folder,room):self.stopped=True;room(1);room()
    def resume_original(self):self.stopped=False
    def validate(self):assert self.stopped and not self.retiring
    def retire(self,answer,room):assert answer==c.YES;room();self.retiring=True
def reject(fn):
    try:fn()
    except (ValueError,FileNotFoundError):return
    raise AssertionError('Expected rejection')
def native(tmp):
    disk.windows(tmp)
    system=Path(os.environ['SystemRoot'])/'System32'
    ps=c.plain(system/'WindowsPowerShell'/'v1.0'/'powershell.exe',shared=True)
    with c.exclusive():
        info=c.observed(ps,tmp/'program',tmp/'state',2012345678)
        assert info['local'] and info['desktop'] and info['programs']
        folder=tmp/'Private archive'
        c.protect(folder,info['sid'],system)
    print('PASS - Windows shared PowerShell, user folders, launcher mutexes, process checks and private directory.')
    media=Path(sys.argv[1]).resolve()
    c.check_media(media)
    disk.media(media)
    p=tmp/'Clean-1.1.8.pyz'
    with zipfile.ZipFile(p,'w') as z:z.write(media,c.EXE)
    exe=c.media(folder,p)
    c.run([exe,'--test-extraction'],timeout=240)
    print('PASS - Exact CI 3700 Windows payload verified and extracted in a disposable location.')
def signed(local,state):
    d=local/('ARS-1.1.8-Signed-TEST-'+c.COMMIT[:12])/'windows'
    d.mkdir(parents=True)
    save(d/'release.zip',b'test')
    update=checksum(d/'release.zip')
    record(d.parent/'release-record.json',dict(version='1.1.8',commit=c.COMMIT,published=False,liveUpdatesApproved=False,platforms=['windows']))
    record(d/'manifest.json',dict(platform='windows',product='ARS Distributor',version='1.1.8',commit=c.COMMIT,sha256=update))
    key=state/'release-signing-public.pem'
    node=shutil.which('node')
    js="""
const [key,man,sig]=process.argv.slice(1),c=require('crypto'),fs=require('fs');
const {publicKey,privateKey}=c.generateKeyPairSync('rsa',{modulusLength:2048});
fs.writeFileSync(key,publicKey.export({type:'spki',format:'pem'}));
fs.writeFileSync(sig,c.sign('sha256',fs.readFileSync(man),privateKey));
console.log(c.createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex'));
"""
    pin=c.run([node,'-e',js,key,d/'manifest.json',d/'manifest.sig'])
    reject(lambda:c.verify_update(local,state,node))
    with patch.object(c,'UPDATE',update),patch.object(c,'PUBLISHER',pin):
        c.verify_update(local,state,node)
        with (d/'manifest.sig').open('ab') as f:f.write(b'x')
        reject(lambda:c.verify_update(local,state,node))
    print('PASS - Only matching publisher, manifest, signature and local package accepted with disposable keys.')
def fixture(tmp):
    local=tmp/'DELL'/'AppData'/'Local'
    state=local/'RS Nextward'/'ARS Distributor'
    rt,ctl=state/'runtime',state/'desktop-control'
    app=local/'ARS Distributor'
    desk,progs=tmp/'Desktop',tmp/'Programs'
    for x in [rt,ctl,app,desk,progs]:x.mkdir(parents=True)
    sid='S-1-5-21-1'
    obs=dict(desktop=str(desk),programs=str(progs),local=str(local),sid=sid)
    review=lambda:c.snapshot(local,lambda *args:obs)
    record(app/'package.json',dict(version='1.1.4'))
    record(app/'PILOT-FILES.json',{})
    record(rt/'.ars-writer-loss.json',dict(schema=1,pid=1234,reason='writer-lease-lost',reconciliationRequired=True))
    pw='a'*96
    save(rt/'.env.local',('ARS_WINDOWS_PILOT=1\nARS_WINDOWS_DB_PASSWORD='+pw+'\nDATABASE_URL=postgresql://ars:'+pw+'@127.0.0.1:5433/'+DB+'\n').encode())
    bind=ctl/'database-binding.json'
    record(bind,dict(schema=1,activationAllowed=False,context='desktop-linux',endpoint='npipe:////./pipe/dockerDesktopLinuxEngine',project=PROJECT,volume=VOLUME,database=DB,port=5433,systemIdentifier='11111',databaseOid='16384'))
    ident=state/'installation-identity.json'
    base=dict(schema=1,desktopSid=sid,installation=str(app))
    record(ident,dict(**base,kind='windows-installation-identity-observation',packageManifestDigest=checksum(app/'PILOT-FILES.json').upper()))
    record(state/'runtime-registration.json',dict(schema=1,project=str(app),runtime=str(rt),activationAllowed=False,desktopSid=sid,kind='windows-fresh-runtime-registration',originalConfigurationRetained=True,installationIdentityDigest=checksum(ident),databaseBindingDigest=checksum(bind)))
    links={}
    for n,link in enumerate([desk/'ARS Distributor.lnk',progs/'ARS Distributor.lnk',progs/'RS Nextward Maintenance Center.lnk']):
        save(link,b'fixture')
        links[str(link)]=dict(sha256=checksum(link).upper(),workingDirectory=str(app),launcher=str(app/('Maintenance-ARS-Distributor.vbs' if n==2 else 'Launch-Hardware-POS.vbs')))
    record(state/'desktop-registration.json',dict(**base,kind='windows-desktop-registration-observation',files=links))
    signed(local,state)
    old=review()
    obs['sid']='S-1-5-21-2'
    reject(review)
    obs['sid']=sid
    for p in (bind,link,ident,rt/'.env.local'):
        b=p.read_bytes()
        p.write_bytes(b.replace(b'5433',b'5434') if p.name=='.env.local' else b+b' ')
        reject(review)
        p.write_bytes(b)
    hold=ctl/'installed-update-pending.json'
    record(hold,{})
    reject(review)
    hold.unlink()
    journal=state.parent/'ARS-setup-checkpoints'
    journal.mkdir()
    record(journal/('a'*32+'-database-ready.json'),{})
    reject(review)
    record(journal/('a'*32+'-completed.json'),{})
    assert review()==old
    print('PASS - Changed identity, settings, shortcut, binding and incomplete maintenance/Setup rejected.')
    for scenario in ['cancel','bad answer','change','collision','tamper','low-space','last-check','success']:
        p=Model()
        folder=tmp/scenario
        folder.mkdir()
        exe=folder/'synthetic'
        save(exe,b'fixture')
        answer={'cancel':'','bad answer':'CLEAN'}.get(scenario,c.YES)
        if scenario=='tamper':reject(lambda:c.check_media(exe))
        if scenario=='collision':(folder/'old-registration').mkdir()
        final_review=review if scenario!='change' else lambda:{}
        with patch.object(c,'MEDIA',checksum(exe) if scenario!='tamper' else c.MEDIA),patch.object(shutil,'disk_usage',lambda f:type('Disk',(),dict(free=20*1024**3))()):
            call=lambda:c.transition(p,old,folder,exe,final_review,lambda _:answer,disk.Room(scenario))
            if scenario in ('change','collision','tamper','low-space','last-check'):reject(call)
            elif scenario=='success':assert call()
            else:assert not call()
        if scenario=='success':
            assert p.retiring and not app.exists() and not state.exists() and not any(x.exists() for x in old['links'])
            assert (folder/'old-registration'/'runtime'/'.ars-writer-loss.json').is_file()
        else:assert not p.stopped and not p.retiring and review()==old
        print('PASS - '+scenario)
disk.checks()
with tempfile.TemporaryDirectory() as path:
    tmp=Path(path).resolve()
    if os.name=='nt':native(tmp)
    fixture(tmp)
