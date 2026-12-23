import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createAutomaticDesktopUpdate,supportsManagedAutomaticPreparation} from '../scripts/automatic-desktop-update.mjs';
function fixture(){
 let state={phase:'idle'},enabled=true;const calls=[];
 const coordinator=createAutomaticDesktopUpdate({allowed:()=>enabled,download:{status:()=>state,prepareOneClick:version=>{calls.push(version);state={phase:'downloading',version};return true;}}});
 return {coordinator,calls,set:next=>state=next,disable:()=>enabled=false};
}
const offer={state:'available',version:'1.0.18'};
test('protected startup cannot inspect, defer or start an update even when the desktop is quiet',()=>{
 for(const permission of [false,undefined,'true',1]){
  let allowed=permission;
  const coordinator=createAutomaticDesktopUpdate({allowed:()=>allowed,idle:()=>true,download:{
   status:()=>assert.fail('checked download while blocked'),
   prepareOneClick:()=>assert.fail('prepared download while blocked')
  }});
  assert.equal(coordinator.observe(offer),false);
  assert.equal(coordinator.readyVersion(offer),null);
  allowed=true;
  assert.equal(coordinator.takeDeferredCheck({...offer,checking:false,checkedAt:new Date(0).toISOString()}),false);
 }
});
test('signed offer starts background preparation once, never starts installation',()=>{
 const f=fixture();
 for(const value of [{state:'unavailable'},null,{state:'available',version:'1.0.18;bad'}])assert.equal(f.coordinator.observe(value),false);
 assert.equal(f.coordinator.observe(offer),true);
 assert.equal(f.coordinator.readyVersion(offer),null);
 f.set({phase:'cancelled',version:offer.version});assert.equal(f.coordinator.observe(offer),false);
 f.set({phase:'idle'});assert.equal(f.coordinator.observe(offer),false);
 assert.deepEqual(f.calls,['1.0.18']);
});
test('unhealthy, manually busy, stale or failed prepared releases cannot offer install-on-close',()=>{
 const f=fixture();
 for(const phase of ['downloading','building','failed','backup-failed','cancelled']){
  f.set({phase,version:offer.version});assert.equal(f.coordinator.observe(offer),false);assert.equal(f.coordinator.readyVersion(offer),null);
 }
 f.set({phase:'build-staged',version:'1.0.19'});assert.equal(f.coordinator.readyVersion(offer),null);
 f.set({phase:'build-staged',version:offer.version});assert.equal(f.coordinator.readyVersion(offer),offer.version);
 assert.equal(f.coordinator.readyVersion({state:'current'}),null);
 f.disable();assert.equal(f.coordinator.observe(offer),false);assert.equal(f.coordinator.readyVersion(offer),null);
});
test('native close offers only after draft checks and delegates to verified graphical installer',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const host=read('scripts/windows-desktop-host.cs'),bridge=read('scripts/open-windows-registered-maintenance.ps1'),installer=read('scripts/show-windows-installed-update.ps1'),server=read('server.ts');
 assert.match(host,/if\(proceed&&!IsDisposed&&!boundServerExited\)FinishCloseWithPreparedUpdate\(\)/);
 assert.match(host,/if\(windowsSessionEnding\|\|version==null\)\{FinishGracefulShutdown\(\);return;\}/);
 assert.match(host,/if\(code==10\)\{closing=true;FinishGracefulShutdown\(\);return;\}/);
 assert.match(bridge,/ExpectedPreparedVersion/);
 assert.match(bridge,/Original update entry differs/);
 assert.match(bridge,/Selected update entry differs/);
 assert.match(installer,/\$status\.version -cne \$ExpectedPreparedVersion/);
 assert.match(installer,/Dialog|MessageBox/);
 assert.match(installer,/INSTALL VERIFIED UPDATE/);
 // Only selected releases with verified fresh coordinator provenance opt in.
 assert.match(server,/verifiedOperationalRelease&&supportsManagedAutomaticPreparation/);
 assert.match(server,/if\(automaticPreparationAllowed\(\)\)automaticDesktopUpdate=createAutomaticDesktopUpdate\(\{download,allowed:automaticPreparationAllowed,idle:idleForPreparation\}\)/);
 assert.match(server,/connectOfficial:platform==='windows'&&!!desktopCheckpoint&&!managedDesktopCheckpoint/);
 assert.match(server,/if\(!signal\.aborted\)automaticDesktopUpdate\?\.observe\(offer\)/);
});

test('managed automatic preparation requires a manifest-bound fresh coordinator protocol',()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ars-auto-provenance-')));
 try{
  const state=join(root,'state'),control=join(state,'desktop-control'),runtime=join(state,'runtime'),project=join(root,'original');
  for(const dir of [control,runtime,project])mkdirSync(dir,{recursive:true});
  const loc={state,control,runtime,platform:'win32'};
  const write=(p,value)=>{const raw=JSON.stringify(value);writeFileSync(p,raw);return createHash('sha256').update(raw).digest('hex');};
  const packagePath=join(project,'package.json'),manifestPath=join(project,'PILOT-FILES.json'),identityPath=join(state,'installation-identity.json'),registrationPath=join(state,'runtime-registration.json');
  const databaseBindingDigest=write(join(control,'database-binding.json'),{fixture:true});
  const sid='S-1-5-21-123';
  const build=(kind='windows-fresh-runtime-registration',protocol='fresh-registered-v1')=>{
   const packageDigest=write(packagePath,{version:'1.0.28',arsWindowsAutomaticUpdateProtocol:protocol});
   const packageManifestDigest=write(manifestPath,{'package.json':{sha256:packageDigest.toUpperCase()}});
   const installationIdentityDigest=write(identityPath,{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid:sid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false,packageManifestDigest:packageManifestDigest.toUpperCase()});
   write(registrationPath,{schema:1,kind,project,runtime,desktopSid:sid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
  };
  assert.equal(supportsManagedAutomaticPreparation(loc),false);
  build();assert.equal(supportsManagedAutomaticPreparation(loc),true);
  assert.equal(supportsManagedAutomaticPreparation({...loc,platform:'linux'}),false);
  write(packagePath,{version:'1.0.29',arsWindowsAutomaticUpdateProtocol:'fresh-registered-v1'});
  assert.equal(supportsManagedAutomaticPreparation(loc),false);
  build();write(manifestPath,{'package.json':{sha256:'a'.repeat(64)}});
  assert.equal(supportsManagedAutomaticPreparation(loc),false);
  build('windows-migrated-runtime-registration');assert.equal(supportsManagedAutomaticPreparation(loc),false);
  build('windows-fresh-runtime-registration','');assert.equal(supportsManagedAutomaticPreparation(loc),false);
  build();write(join(control,'database-binding.json'),{fixture:false});
  assert.equal(supportsManagedAutomaticPreparation(loc),false);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('only explicit approval can start work; Later closes normally and result must match the selected release',()=>{
 const ui=readFileSync(new URL('../scripts/show-windows-installed-update.ps1',import.meta.url),'utf8');
 assert.match(ui,/\$dialog.CancelButton=\$later/);
 assert.match(ui,/\$dialog.Add_Shown\(\{\[void\]\$later.Focus\(\)/);
 assert.match(ui,/if \(-not \(Show-ArsUpdateChoice[^\n]+\{\s*if \(\$ExpectedPreparedVersion\) \{exit 10\}\s*return\s*\}/);
 assert.ok(ui.indexOf('if (-not (Show-ArsUpdateChoice')<ui.indexOf('$prepared=Invoke-ArsUpdateWorker'));
 assert.match(ui,/\$success=Test-ArsUpdateOutcome \$completed \$version \$status.installedVersion/);
 assert.match(ui,/\$r.operationalReady -isnot \[bool\]/);
 assert.match(ui,/\$r.status -ceq 'completed' -and \$r.version -ceq \$requested/);
 assert.match(ui,/\$r.status -ceq 'rolled-back' -and \$r.version -ceq \$previous/);
});

test('a busy desktop defers the signed offer and never prepares from cached metadata',()=>{
 let quiet=false,healthy=true,phase='idle';
 const calls=[];
 const coordinator=createAutomaticDesktopUpdate({allowed:()=>healthy,idle:()=>quiet,download:{
  status:()=>({phase,version:offer.version}),
  prepareOneClick:v=>{calls.push(v);return true;}
 }});
 const now=Date.now(),details={...offer,checking:false,checkedAt:new Date(now).toISOString()};
 assert.equal(coordinator.observe(offer),false);
 assert.equal(coordinator.takeDeferredCheck(details,now+60000),false);
 quiet=true;
 assert.equal(coordinator.takeDeferredCheck(details,now+9999),false);
 assert.equal(coordinator.takeDeferredCheck({...details,checking:true},now+60000),false);
 healthy=false;
 assert.equal(coordinator.takeDeferredCheck(details,now+60000),false);
 healthy=true;
 assert.equal(coordinator.takeDeferredCheck(details,now+60000),true);
 assert.equal(coordinator.takeDeferredCheck(details,now+60000),false);
 assert.deepEqual(calls,[]);
 assert.equal(coordinator.observe({state:'unavailable'}),false);
 assert.deepEqual(calls,[]);
 assert.equal(coordinator.observe(offer),true);
 assert.equal(coordinator.observe(offer),false);
 assert.deepEqual(calls,[offer.version]);
 phase='build-staged';
 quiet=false;
 assert.equal(coordinator.readyVersion(offer),null);
 quiet=true;
 assert.equal(coordinator.readyVersion(offer),offer.version);
});

test('withdrawn, changed or cancelled updates cannot replay deferred preparation',()=>{
 for(const replacement of [{state:'current'},{state:'available',version:'1.0.19'},{state:'unavailable'}]){
  let quiet=false;
  const c=createAutomaticDesktopUpdate({allowed:()=>true,idle:()=>quiet,download:{
   status:()=>({phase:'idle'}),prepareOneClick:()=>assert.fail('unexpected preparation')
  }});
  const details={checking:false,checkedAt:'2026-01-01T00:00:00Z'};
  assert.equal(c.observe(offer),false);
  quiet=true;
  assert.equal(c.takeDeferredCheck({...details,...replacement},Date.parse('2026-01-02')),false);
  assert.equal(c.takeDeferredCheck({...details,...offer},Date.parse('2026-01-02')),false);
 }
});
