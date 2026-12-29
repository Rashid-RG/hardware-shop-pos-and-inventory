import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {bindAdmittedDesktopResponse,createMutationAdmissionTracker,isAuditedDesktopReadRequest} from '../scripts/mutation-admission-evidence.mjs';
import {captureDesktopSessionBinding,checkpointName,createDesktopSessionCheckpoint,inspectDesktopRestartCheckpoint,observeDesktopRestartEvidence,verifyDesktopSessionDatabase} from '../scripts/windows-desktop-session-checkpoint.mjs';
const digest=raw=>createHash('sha256').update(raw).digest('hex');
function fixture(t){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-reboot-')));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const project=path.join(base,'project'),state=path.join(base,'state'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime');
 for(const p of [project,state,control,runtime,path.join(project,'dist'),path.join(runtime,'uploads'),path.join(runtime,'backups')])fs.mkdirSync(p);
 const loc={platform:'win32',state,control,runtime};
 const write=(p,r)=>{const raw=JSON.stringify(r);fs.writeFileSync(p,raw);return digest(raw);};
 const databaseBindingDigest=write(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,database:'hardware_pos_ars',databaseOid:'16384',systemIdentifier:'1234567890123456789',port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'desktop-linux',endpoint:'npipe://test'});
 const desktopSid='S-1-5-21-123';
 const installationIdentityDigest=write(path.join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
 write(path.join(state,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
 fs.writeFileSync(path.join(runtime,'.env.local'),'SYNTHETIC=true');
 fs.writeFileSync(path.join(project,'dist','server.cjs'),'// test only');
 write(path.join(project,'package.json'),{version:'1.0.1'});
 const pipe='ars-pos-'+'a'.repeat(32),pid=456,startedUtc='638000000000000000';
 const recordPath=path.join(control,'instance.json');
 write(recordPath,{schema:1,project,pid,pipe,startedUtc,protectedSecret:'synthetic'});
 const file=path.join(control,checkpointName(pipe)),version='1.0.1';
 const binding=captureDesktopSessionBinding(loc,project,version);
 let healthy=true;
 const create=()=>createDesktopSessionCheckpoint({file,identity:{...binding,pid,pipe},mayIdle:()=>healthy});
 const inspect=()=>inspectDesktopRestartCheckpoint(loc,project,version);
 return {loc,project,recordPath,file,binding,create,inspect,write,unhealthy:()=>{healthy=false;},healthy:()=>{healthy=true;}};
}
test('old untracked sessions and startup-in-progress never authorize automatic restart',t=>{
 const f=fixture(t);
 assert.throws(f.inspect,{code:'ENOENT'});
 const c=f.create();
 assert.throws(f.inspect,/not proven settled/);
 c.startupFinished();
 assert.equal(f.inspect().phase,'idle');
});
test('overlapping admitted activity retains busy evidence until every operation settles',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const one=c.enter(),two=c.enter();
 assert.throws(f.inspect,/not proven settled/);
 one();one();
 assert.throws(f.inspect,/not proven settled/);
 two();assert.equal(f.inspect().phase,'idle');
 assert.equal(c.finishShutdown(true),true);assert.equal(f.inspect().phase,'drained');
});
test('uncertain response or transaction cannot be converted to clean by later work',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 c.enter()(false);c.enter()();
 assert.throws(f.inspect,/not proven settled/);
 assert.equal(c.finishShutdown(true),false);
});
test('unhealthy writer or invalidation keeps restart blocked',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 c.invalidate();assert.throws(f.inspect,/not proven settled/);
 const finish=c.enter();f.unhealthy();finish();assert.throws(f.inspect,/not proven settled/);
});
test('torn evidence, different process, changed runtime and retained incident are rejected',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const before=fs.readFileSync(f.file),record=fs.readFileSync(f.recordPath);
 fs.writeFileSync(f.file,'{"phase":"idle"');assert.throws(f.inspect);
 fs.writeFileSync(f.file,before);
 const r=JSON.parse(record);f.write(f.recordPath,{...r,pid:r.pid+1});assert.throws(f.inspect,/not proven settled/);
 fs.writeFileSync(f.recordPath,record);
 fs.writeFileSync(path.join(f.loc.runtime,'.env.local'),'SYNTHETIC=changed');assert.throws(f.inspect,/not proven settled/);
 fs.writeFileSync(path.join(f.loc.runtime,'.env.local'),'SYNTHETIC=true');
 for(const [root,name] of [[f.loc.runtime,'.ars-writer-loss.json'],[f.loc.control,'maintenance.json'],[f.loc.control,'installed-update-pending.json']]){
  const p=path.join(root,name);fs.writeFileSync(p,'{}');assert.throws(f.inspect,/blocks|dedicated recovery/);fs.unlinkSync(p);
 }
 assert.equal(f.inspect().phase,'idle');
});
test('changed checkpoint cannot admit another operation',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 fs.writeFileSync(f.file,'{}');assert.throws(()=>c.enter(),/changed/);
});
test('registered database identity must match actual PostgreSQL identity',async t=>{
 const f=fixture(t);
 await verifyDesktopSessionDatabase({query:async()=>({rows:[f.binding.database]})},f.binding);
 await assert.rejects(verifyDesktopSessionDatabase({query:async()=>({rows:[{...f.binding.database,databaseOid:'16385'}]})},f.binding),/identity differs/);
});

test('unhealthy drain cannot publish a clean restart checkpoint',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const finish=c.enter();f.unhealthy();finish();
 assert.equal(c.finishShutdown(false),false);assert.throws(f.inspect,/not proven settled/);
});

test('busy session receives a precise diagnostic but cannot authorize startup',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const finish=c.enter();
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 const before=fs.readFileSync(f.file);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.deepEqual(fs.readFileSync(f.file),before);
 finish();assert.equal(f.inspect().phase,'idle');
 c.enter()(false);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.equal(c.finishShutdown(true),false);
});

test('an unresolved commit intent independently blocks an otherwise settled checkpoint',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const p=path.join(f.loc.control,'commit-intent-retained.json');fs.writeFileSync(p,'{}');
 assert.throws(f.inspect,/commit intent/);assert.equal(fs.existsSync(p),true);
});

test('busy evidence can be observed but never grants startup',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();c.enter();
 const before=fs.readFileSync(f.file);
 const r=observeDesktopRestartEvidence(f.loc,f.project,'1.0.1');
 assert.equal(r.phase,'busy');assert.equal(r.startupAllowed,false);assert.equal(r.recoveryAllowed,false);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.deepEqual(fs.readFileSync(f.file),before);
});
test('observation still refuses a different registered runtime or incident',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();c.enter();
 fs.writeFileSync(path.join(f.loc.runtime,'.ars-writer-loss.json'),'{}');
 assert.throws(()=>observeDesktopRestartEvidence(f.loc,f.project,'1.0.1'));
});

test('same live session can settle only after all activity and a transient health pause end',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const done=c.enter();f.unhealthy();done();
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.equal(c.refreshSettledAfterWriterVerification(),false);
 f.healthy();assert.equal(c.refreshSettledAfterWriterVerification(),true);
 assert.equal(f.inspect().phase,'idle');
 const pending=c.enter();assert.equal(c.refreshSettledAfterWriterVerification(),false);
 pending(false);assert.equal(c.refreshSettledAfterWriterVerification(),false);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
});
test('unresolved commit prevents idle or drained publication, including after health returns',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const done=c.enter();
 const marker=path.join(f.loc.control,'commit-intent-retained.json');fs.writeFileSync(marker,'{}');
 done();assert.equal(c.refreshSettledAfterWriterVerification(),false);
 assert.equal(c.finishShutdown(true),false);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.equal(fs.existsSync(marker),true);
});
test('changed durable evidence cannot be silently settled by healthy heartbeat',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const done=c.enter();f.unhealthy();done();f.healthy();
 fs.appendFileSync(f.file,' ');
 assert.throws(()=>c.refreshSettledAfterWriterVerification(),/changed/);
});

test('idle and drained are eligible only when no retained commit or incident exists',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 assert.equal(f.inspect().phase,'idle');
 const marker=path.join(f.loc.control,'Commit-Intent-unknown.json');
 fs.writeFileSync(marker,'malformed evidence');
 assert.throws(f.inspect,{code:'ARS-DESKTOP-COMMIT-INTENT'});
 fs.unlinkSync(marker);
 assert.equal(c.finishShutdown(true),true);
 assert.equal(f.inspect().phase,'drained');
 fs.writeFileSync(path.join(f.loc.runtime,'.ars-writer-loss.json'),'{}');
 assert.throws(f.inspect,/recovery evidence/);
});

test('idle projection peek never rearms recovery and becomes unavailable on any activity',t=>{
 const f=fixture(t),c=f.create();assert.equal(c.peekSettledCheckpoint(),undefined);
 c.startupFinished();const before=c.peekSettledCheckpoint();
 assert.equal(before.checkpointDigest,f.inspect().checkpointDigest);
 assert.deepEqual(c.peekSettledCheckpoint(),before);
 const finish=c.enter();assert.equal(c.peekSettledCheckpoint(),undefined);
 finish();assert.notEqual(c.peekSettledCheckpoint().checkpointDigest,before.checkpointDigest);
 fs.writeFileSync(path.join(f.loc.control,'commit-intent-retained.json'),'{}');
 assert.equal(c.peekSettledCheckpoint(),undefined);
 assert.equal(c.observeBeforeWriterLoss().activity,'unsettled-or-unknown');
});


test('failed shutdown retains busy evidence and records bounded non-authorizing diagnostics',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const pending=c.enter();
 const before=fs.readFileSync(f.file);
 assert.equal(c.finishShutdown(true),false);
 const report=path.join(f.loc.control,'shutdown-diagnostic-'+'a'.repeat(32)+'.json');
 const raw=fs.readFileSync(report);const d=JSON.parse(raw);
 assert.equal(d.kind,'windows-desktop-shutdown-diagnostic');
 assert.equal(d.active,1);assert.equal(d.fault,false);assert.equal(d.verifiedHealthy,true);
 assert.equal(d.retainedIntent,false);assert.equal(d.startupAllowed,false);assert.equal(d.recoveryAllowed,false);
 assert.deepEqual(fs.readFileSync(f.file),before);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 pending(false);assert.equal(c.finishShutdown(true),false);
 assert.deepEqual(fs.readFileSync(report),raw);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
});
test('faulted shutdown diagnostics distinguish a completed but uncertain operation',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();c.enter()(false);
 assert.equal(c.finishShutdown(true),false);
 const d=JSON.parse(fs.readFileSync(path.join(f.loc.control,'shutdown-diagnostic-'+'a'.repeat(32)+'.json'),'utf8'));
 assert.equal(d.active,0);assert.equal(d.fault,true);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
});

test('interrupted desktop maintenance review never authorizes or performs a restart',()=>{
 const native=fs.readFileSync(new URL('../scripts/windows-desktop-restart-review.ps1',import.meta.url),'utf8');
 const review=native.slice(native.indexOf('function Get-ArsInterruptedDesktopObservation('));
 assert.ok(review.length>100);
 assert.match(review,/Local\\ARSDistributorPOSLauncher/);
 assert.match(review,/\$mutex\.WaitOne\(0\)/);
 assert.match(review,/Assert-ArsSameBootDrainedProcessAbsent/);
 assert.match(review,/Assert-ArsPreviousDesktopBoot/);
 assert.match(review,/windows-desktop-restart-review\.mjs/);
 assert.match(review,/\$o\.recordDigest -cne \$digest/);
 assert.match(review,/\$o\.checkpointDigest -cne \$checkpointDigest/);
 assert.match(review,/\$o\.automaticReplayAllowed -isnot \[bool\]/);
 assert.match(review,/\$total -ne \$o\.intentCount/);
 assert.doesNotMatch(review,/Complete-ArsVerifiedDesktopRestart|Move-Item|Remove-Item|Start-Process|start-local\.ps1|Stop-Process/);
 const menu=fs.readFileSync(new URL('../scripts/windows-maintenance-center.ps1',import.meta.url),'utf8');
 const branch=menu.slice(menu.indexOf('if ($busyStopped) {'),menu.indexOf('$action=Show-ArsMaintenanceMenu -Stopped'));
 assert.match(branch,/Check previous session/);
 assert.match(branch,/Get-ArsInterruptedDesktopObservation/);
 assert.match(branch,/Billing remains stopped pending recovery review/);
 assert.doesNotMatch(branch,/Start-ArsInstalledLifecycle|Remove-Item|start-local\.ps1/);
});

test('background and billing uncertainty produce separate bounded non-authorizing diagnostics',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const finishBackground=c.enter('background'),finishDatabase=c.enter('database'),finishRequest=c.enter('request');
 c.setBackgroundStage('cloud-backup');
 assert.equal(c.recordDiagnostic('background-stage-failed'),true);
 const diagnostic=name=>path.join(f.loc.control,'session-diagnostic-'+'a'.repeat(32)+'-'+name+'.json');
 const saved=fs.readFileSync(diagnostic('background-stage-failed'));
 const observed=JSON.parse(saved);
 assert.equal(observed.backgroundStage,'cloud-backup');
 assert.deepEqual(observed.activeByCategory,{startup:0,database:1,request:1,background:1,unspecified:0});
 assert.equal(observed.active,3);
 assert.equal(observed.startupAllowed,false);
 assert.equal(observed.recoveryAllowed,false);
 assert.equal(observed.automaticReplayAllowed,false);
 c.setBackgroundStage('invoice-email');
 assert.equal(c.recordDiagnostic('background-stage-failed'),false);
 assert.deepEqual(fs.readFileSync(diagnostic('background-stage-failed')),saved);
 assert.equal(c.recordDiagnostic('arbitrary private input'),false);
 assert.throws(()=>c.setBackgroundStage('arbitrary private input'));
 assert.throws(()=>c.enter('arbitrary private input'));
 c.setBackgroundStage(null);
 finishDatabase();finishRequest(false);finishBackground();
 const failed=JSON.parse(fs.readFileSync(diagnostic('activity-failed')));
 assert.equal(failed.category,'request');
 assert.equal(failed.fault,true);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.equal(c.refreshSettledAfterWriterVerification(),false);
 assert.equal(c.finishShutdown(true),false);
});
test('crash diagnostic alone cannot change the checkpoint or authorize restart',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();c.enter('database');
 const before=fs.readFileSync(f.file);
 assert.equal(c.recordDiagnostic('uncaught-exception'),true);
 assert.deepEqual(fs.readFileSync(f.file),before);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 const s=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 for(const [event,reason] of [['uncaughtException','uncaught-exception'],['unhandledRejection','unhandled-rejection']]){
  const handler=s.slice(s.indexOf("process.on('"+event+"'"),s.indexOf("process.on('"+event+"'")+350);
  assert.ok(handler.includes("desktopCheckpoint.recordDiagnostic('"+reason+"')"));
  assert.match(handler,/desktopCheckpointFailure\(error\)/);
 }
});

test('explicit interrupted business review checks nine invariants and saved drafts, but grants no authority',async()=>{
 const {inspectInterruptedBusinessSummary}=await import('../scripts/windows-desktop-restart-protection.mjs');
 const {recoveryChecks}=await import('../scripts/writer-loss-business-reconciliation.mjs');
 for(const exception of [false,true]){
  const calls=[];let guardCalls=0;
  const c={query:async sql=>{
   calls.push(sql);
   if(Object.values(recoveryChecks).includes(sql))return {rows:[{n:exception&&sql===recoveryChecks.unbalancedJournals?'1':'0'}]};
   assert.equal(sql,'SELECT count(*)::text AS saved FROM public.ars_editable_invoice_drafts');
   return {rows:[{saved:'2'}]};
  }};
  const report=await inspectInterruptedBusinessSummary(c,async()=>{guardCalls++;});
  assert.equal(report.state,exception?'exceptions-detected':'structural-checks-matched');
  assert.equal(Object.keys(report.checks).length,9);
  assert.equal(report.savedDraftCount,'2');
  assert.equal(report.startupAllowed,false);
  assert.equal(report.recoveryAllowed,false);
  assert.equal(report.accountingVerified,false);
  assert.equal(report.automaticReplayAllowed,false);
  assert.equal(calls.length,10);
  assert.equal(guardCalls,20);
  assert.ok(calls.every(sql=>sql.startsWith('SELECT ')));
 }
 const malformed={query:async sql=>({rows:[Object.values(recoveryChecks).includes(sql)?{n:'0'}:{saved:null}]})};
 await assert.rejects(inspectInterruptedBusinessSummary(malformed,async()=>{}),/Invalid saved draft count/);
 await assert.rejects(inspectInterruptedBusinessSummary(malformed,async()=>{throw Error('fence lost');}),/fence lost/);
});

test('typed interrupted-session refusal navigates to maintenance without starting a replacement server',()=>{
 const native=fs.readFileSync(new URL('../scripts/windows-desktop-restart-review.ps1',import.meta.url),'utf8');
 const launcher=fs.readFileSync(new URL('../scripts/start-local.ps1',import.meta.url),'utf8');
 const menu=fs.readFileSync(new URL('../scripts/windows-maintenance-center.ps1',import.meta.url),'utf8');
 assert.match(native,/\$failure\.Data\['ArsDesktopRestartBlockedCode'\]=\$blocked\.code\s+throw \$failure/);
 const start=launcher.indexOf('Complete-ArsVerifiedDesktopRestart (Get-Location).Path $statePath $version');
 const end=launcher.indexOf("Publish-ArsStartupStage 'server'",start);
 assert.ok(start>=0&&end>start);
 const branch=launcher.slice(start,end);
 assert.match(branch,/\$_\.Exception\.Data\['ArsDesktopRestartBlockedCode'\]/);
 assert.match(branch,/\$blockedCode -cnotin @\('ARS-DESKTOP-CHECKPOINT-BUSY','ARS-DESKTOP-COMMIT-INTENT'\)\) \{throw\}/);
 const unlock=branch.indexOf('$launchMutex.ReleaseMutex()');
 const open=branch.indexOf("'windows-maintenance-center.ps1'");
 assert.ok(unlock>=0&&open>unlock);
 assert.match(branch,/'windows-maintenance-center\.ps1'\)\s+return/);
 assert.doesNotMatch(branch,/Remove-Item|Move-Item|Start-Process/);
 assert.match(menu,/\$checkpoint\.phase -ceq 'busy' -or \$retainedCommit/);
});

test('request failure metadata is diagnostic only and cannot turn a failed shutdown into safe restart',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const finish=c.enter('request');
 finish(false,{method:'PUT',route:'/api/invoice-draft',finished:false,statusCode:200,body:{password:'not-recorded'}});
 const file=path.join(f.loc.control,'session-diagnostic-'+'a'.repeat(32)+'-activity-failed.json');
 const d=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.deepEqual(d.request,{method:'PUT',route:'/api/invoice-draft',finished:false,statusCode:200});
 assert.equal(d.startupAllowed,false);assert.equal(d.recoveryAllowed,false);
 assert.equal(c.finishShutdown(true),false);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
});

test('every actual operational background stage is accepted by the bounded diagnostic checkpoint',t=>{
 const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const stages=[...source.matchAll(/observedBackgroundStage\('([^']+)'/g)].map(m=>m[1]);
 for(const required of ['system-notifications','customer-email-recovery','customer-consent-revocation','customer-email-planning','customer-email-delivery'])assert.ok(stages.includes(required));
 assert.equal(new Set(stages).size,stages.length);
 for(const stage of stages){
  const f=fixture(t),c=f.create();c.startupFinished();const finish=c.enter('background');
  c.setBackgroundStage(stage);assert.equal(c.recordDiagnostic('background-stage-failed'),true);
  const diagnostic=JSON.parse(fs.readFileSync(path.join(f.loc.control,'session-diagnostic-'+'a'.repeat(32)+'-background-stage-failed.json'),'utf8'));
  assert.equal(diagnostic.backgroundStage,stage);assert.equal(diagnostic.startupAllowed,false);assert.equal(diagnostic.recoveryAllowed,false);assert.equal(diagnostic.automaticReplayAllowed,false);
  assert.throws(()=>c.setBackgroundStage('arbitrary private input'));c.setBackgroundStage(null);finish();
 }
});


// Exercise the real checkpoint and response lifecycle together, with the
// historical HTTP 200 + premature close rather than only a policy mock.
function cancelDesktopResponse(checkpoint,method,route,{legacy=false,statusCode=200}={}){
 const response=Object.assign(new EventEmitter(),{statusCode,writableFinished:false,req:{method,route:{path:'/api'+route}}});
 const tracker=createMutationAdmissionTracker();
 if(legacy||!isAuditedDesktopReadRequest(method,route)){
  if(['POST','PUT','PATCH','DELETE'].includes(method)){tracker.queued(response);tracker.admitted(response);}
  bindAdmittedDesktopResponse(response,tracker,category=>checkpoint.enter(category));
 }
 response.emit('close');
}
test('cancelled backup drive health while a database operation runs permits a verified clean shutdown only after the operation settles',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const finishDatabase=c.enter('database');
 cancelDesktopResponse(c,'GET','/backup/drive-health');
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 finishDatabase();
 assert.equal(f.inspect().phase,'idle');
 assert.equal(c.finishShutdown(true),true);
 assert.equal(f.inspect().phase,'drained');
 assert.equal(fs.readdirSync(f.loc.control).some(name=>name.startsWith('session-diagnostic-')),false);
});
test('cancelled backup drive health never excuses an interrupted invoice mutation or a retained commit intent',t=>{
 for(const route of ['/invoice-draft','/transactions']){
  const f=fixture(t),c=f.create();c.startupFinished();
  cancelDesktopResponse(c,'GET','/backup/drive-health');
  cancelDesktopResponse(c,'PUT',route);
  assert.equal(c.finishShutdown(true),false);
  assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 }
 const f=fixture(t),c=f.create();c.startupFinished();
 cancelDesktopResponse(c,'GET','/backup/drive-health');
 fs.writeFileSync(path.join(f.loc.control,'commit-intent-retained.json'),'{}');
 assert.equal(c.finishShutdown(true),false);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-COMMIT-INTENT'});
});
test('historical first-failure and shutdown diagnostics can hide subsequent mutation failures; neither authorizes recovery',t=>{
 for(const laterMutation of [false,true]){
  const f=fixture(t),c=f.create();c.startupFinished();
  cancelDesktopResponse(c,'GET','/backup/drive-health',{legacy:true});
  const diagnostic=path.join(f.loc.control,'session-diagnostic-'+'a'.repeat(32)+'-activity-failed.json');
  const first=fs.readFileSync(diagnostic);
  if(laterMutation)cancelDesktopResponse(c,'PUT','/invoice-draft');
  // The legacy format records only the first activity failure.
  assert.deepEqual(fs.readFileSync(diagnostic),first);
  assert.deepEqual(JSON.parse(first).request,{method:'GET',route:'/api/backup/drive-health',finished:false,statusCode:200});
  assert.equal(c.finishShutdown(true),false);
  const shutdown=JSON.parse(fs.readFileSync(path.join(f.loc.control,'shutdown-diagnostic-'+'a'.repeat(32)+'.json')));
  assert.equal(shutdown.active,0);
  assert.equal(shutdown.fault,true);
  assert.equal(shutdown.verifiedHealthy,true);
  assert.equal(shutdown.retainedIntent,false);
  assert.equal(shutdown.sequence,JSON.parse(first).sequence);
  assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 }
});

test('handled owner verification email delivery failure permits normal close and restart without clearing evidence',t=>{
 const f=fixture(t),c=f.create();c.startupFinished();
 const tracker=createMutationAdmissionTracker();
 const response=Object.assign(new EventEmitter(),{statusCode:502,writableFinished:true,req:{method:'POST',route:{path:'/api/admin/business-email/request'}}});
 tracker.queued(response);bindAdmittedDesktopResponse(response,tracker,category=>c.enter(category));tracker.admitted(response);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 const transaction=c.enter('database');transaction(true);
 assert.equal(tracker.confirmOwnerOtpDeliveryFailure(response),true);
 response.emit('finish');
 assert.equal(f.inspect().phase,'idle');
 assert.equal(c.finishShutdown(true),true);
 assert.equal(f.inspect().phase,'drained');
 assert.equal(fs.existsSync(path.join(f.loc.control,'session-diagnostic-'+'a'.repeat(32)+'-activity-failed.json')),false);
});
test('owner verification exception cannot waive dropped responses or retained database commit evidence',t=>{
 for(const mode of ['dropped','retained','unmarked']){
  const f=fixture(t),c=f.create();c.startupFinished();
  const tracker=createMutationAdmissionTracker();
  const response=Object.assign(new EventEmitter(),{statusCode:502,writableFinished:mode!=='dropped',req:{method:'POST',route:{path:'/api/admin/business-email/request'}}});
  tracker.queued(response);bindAdmittedDesktopResponse(response,tracker,category=>c.enter(category));tracker.admitted(response);
  if(mode==='retained')fs.writeFileSync(path.join(f.loc.control,'commit-intent-retained.json'),'synthetic');
  if(mode!=='unmarked')assert.equal(tracker.confirmOwnerOtpDeliveryFailure(response),true);
  response.emit(mode==='dropped'?'close':'finish');
  assert.equal(c.finishShutdown(true),false);
  assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
  if(mode==='retained')assert.equal(fs.readFileSync(path.join(f.loc.control,'commit-intent-retained.json'),'utf8'),'synthetic');
 }
});

test('failed SMTP setup test can close normally only after a complete explicitly handled response',t=>{
 for(const dropped of [false,true]){
  const f=fixture(t),c=f.create();c.startupFinished();
  const tracker=createMutationAdmissionTracker();
  const response=Object.assign(new EventEmitter(),{statusCode:502,writableFinished:!dropped,req:{method:'POST',route:{path:'/api/admin/email-recovery'}}});
  tracker.queued(response);bindAdmittedDesktopResponse(response,tracker,category=>c.enter(category));tracker.admitted(response);
  assert.equal(tracker.confirmEmailSetupTestFailure(response),true);
  response.emit(dropped?'close':'finish');
  assert.equal(c.finishShutdown(true),!dropped);
  if(dropped)assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
  else assert.equal(f.inspect().phase,'drained');
 }
});

// Run the real cloud handler against disposable checkpoints. Replace only
// external dependencies; keep the admission, finish/close and restart rules.
import {stripTypeScriptTypes} from 'node:module';
function cloudSession(t){
 const f=fixture(t),checkpoint=f.create(),tracker=createMutationAdmissionTracker();
 checkpoint.startupFinished();
 const src=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
 const run=section('async function freshCloudCapacity(){','let lastCloudAttempt');
 const post=section("app.post('/api/backup/cloud-run'", "app.post('/api/backup/frequent-schedule'");
 const calls=[];
 let state,handle;
 const deps={
  app:{post:(_,auth,fn)=>{handle=fn;}},requireRole:()=>true,manualBackupAvailable:()=>true,
  installedBackupMode:()=>true,assertCloudUploadAllowed:async()=>{},recoveryOnlyConnection:async()=>!!state.recoveryOnly,backupRoot:f.loc.runtime,
  backupChangeObservationAllowed:()=>true,path,fs:{promises:{readFile:async()=>JSON.stringify(state.previous||null)}},
  inspectInstalledBackupStorage:async()=>{if(state.noFolder)throw Error('storage unavailable');return {capacity:{allowed:!state.localLow},retention:{held:state.held},largestSetBytes:0};},
  inspectInstalledCloudQuota:async()=>{if(state.lockError)throw Error('lock changed');return state.offline?null:{free:!state.driveLow};},
  cloudBackupCapacity:q=>({allowed:q.free}),verifyManagedBackup:async()=>calls.push('verify'),
  observeBusinessBackupChanges:async()=>null,pool:{},
  createVerifiedLocalBackup:async()=>{calls.push('create');if(state.dumpError)throw Error('disk full during dump');return {archive:'test.dump'};},
  runBackupTool:async()=>{calls.push('upload');if(state.uploadError)throw Error('network failed during transfer');}
 };
 Function(...Object.keys(deps),stripTypeScriptTypes('let manualBackupRunning=false,writerActivityEpoch=0,shutdownRequested=false;\n'+run+post))(...Object.values(deps));
 async function request(options={}){
  state=options;
  const res=Object.assign(new EventEmitter(),{
   req:{route:{path:'/api/backup/cloud-run'},method:'POST'},statusCode:200,set(){},
   status(n){this.statusCode=n;return this;},json(body){this.body=body;}
  });
  tracker.queued(res);tracker.admitted(res);
  bindAdmittedDesktopResponse(res,tracker,k=>checkpoint.enter(k));
  await handle(res.req,res);
  res.writableFinished=!options.drop;
  res.emit(options.drop?'close':'finish');
  return res;
 }
 return {f,checkpoint,request,calls};
}
for(const [flag,code] of [['localLow','LOCAL_CAPACITY'],['driveLow','DRIVE_CAPACITY'],['offline','QUOTA_UNAVAILABLE'],['noFolder','STORAGE_UNAVAILABLE'],['held','BACKUP_HELD']]){
 test('completed '+flag+' refusal allows clean close with or without retry',async t=>{
  for(const retry of [false,true]){
   const {f,request,checkpoint,calls}=cloudSession(t);
   for(let n=0;n<4;n++){
    const res=await request({[flag]:true});
    assert.equal(res.statusCode,409);assert.equal(res.body.code,code);assert.equal(res.body.success,false);
    assert.deepEqual(calls,[]);assert.equal(f.inspect().phase,'idle');
   }
   if(retry){assert.equal((await request()).body.success,true);assert.deepEqual(calls,['create','upload']);}
   assert.equal(checkpoint.finishShutdown(true),true);
   assert.equal(f.inspect().phase,'drained');
  }
 });
}
test('an existing failed upload reuses its archive without requesting new space',async t=>{
 const {request,calls,checkpoint}=cloudSession(t);
 assert.equal((await request({previous:{phase:'upload-failed',archive:'old.dump'},localLow:true})).body.success,true);
 assert.deepEqual(calls,['verify','upload']);assert.equal(checkpoint.finishShutdown(true),true);
});
test('ambiguous failures remain blocked even after a successful backup',async t=>{
 for(const options of [{localLow:true,drop:true},{dumpError:true},{uploadError:true},{lockError:true},{previous:{phase:'unknown'}}]){
  const {request,checkpoint,f}=cloudSession(t);
  assert.equal((await request(options)).statusCode,options.drop?409:500);
  assert.equal((await request()).body.success,true);
  assert.equal(checkpoint.finishShutdown(true),false);
  assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 }
});
test('backup refusal cannot clear a concurrent database fault',async t=>{
 const {checkpoint,request,f}=cloudSession(t);
 const finish=checkpoint.enter('database');
 await request({driveLow:true});assert.throws(f.inspect,/not proven settled/);
 finish(false);assert.equal(checkpoint.finishShutdown(true),false);assert.throws(f.inspect,/not proven settled/);
});

test('recovery-only Drive account cannot upload and a clean refusal does not block restart',async t=>{
 const {request,calls,checkpoint,f}=cloudSession(t);
 const res=await request({recoveryOnly:true});
 assert.equal(res.statusCode,409);
 assert.deepEqual(calls,[]);
 assert.equal(checkpoint.finishShutdown(true),true);
 assert.equal(f.inspect().phase,'drained');
});

test('local backup checks disk and existing locks before launching tools; failures after launch remain uncertain',async t=>{
 const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const handler=source.slice(source.indexOf("app.post('/api/backup/local-run'"),source.indexOf('// Only managed archives'));
 for(const state of ['held','recovery','full','denied','fresh','toolError']){
  const f=fixture(t),c=f.create(),tracker=createMutationAdmissionTracker();c.startupFinished();
  let route,starts=0;
  const deps={app:{post:(_,auth,fn)=>{route=fn;}},requireRole:()=>true,backupRoot:f.loc.runtime,
   manualBackupAvailable:()=>true,installedBackupMode:()=>true,
   fs:{promises:{readdir:async()=>{
    if(state==='denied'||state==='fresh')throw Object.assign(Error(),{code:state==='fresh'?'ENOENT':'EPERM'});
    return state==='held'?['.ars-local-backup.lock']:state==='recovery'?['.ars-drive-recovery.lock']:[];
   },statfs:async()=>({bavail:state==='full'?0:1000})}},
   createVerifiedLocalBackup:async()=>{starts++;if(state==='toolError')throw Error('tool interrupted');return {success:true};}};
  Function(...Object.keys(deps),stripTypeScriptTypes('let manualBackupRunning=false,writerActivityEpoch=0;\n'+handler))(...Object.values(deps));
  const res=Object.assign(new EventEmitter(),{req:{method:'POST',route:{path:'/api/backup/local-run'}},statusCode:200,set(){},status(n){this.statusCode=n;return this;},json(b){this.body=b;}});
  tracker.queued(res);tracker.admitted(res);bindAdmittedDesktopResponse(res,tracker,k=>c.enter(k));
  await route(res.req,res);res.emit('finish');
  assert.equal(starts,['fresh','toolError'].includes(state)?1:0);
  assert.equal(res.statusCode,state==='fresh'?200:state==='toolError'?500:409);
  assert.equal(c.finishShutdown(true),state!=='toolError');
 }
});

test('schedule setup refuses configuration problems before SQL and keeps an uncertain SQL error blocked',async t=>{
 const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const route=source.slice(source.indexOf("app.post('/api/backup/cloud-schedule'"),source.indexOf("app.get('/api/backup/local-package'"));
 for(const state of ['missing','offline','recovery','sql','ok']){
  const f=fixture(t),c=f.create(),tracker=createMutationAdmissionTracker();c.startupFinished();
  let run,writes=0;
  const deps={app:{post:(_,auth,fn)=>{run=fn;}},requireRole:()=>true,backupRoot:f.loc.runtime,
   manualBackupAvailable:()=>true,installedBackupMode:()=>true,backupScheduleAvailable:()=>true,
   readCloudRemoteTypes:async()=>{if(state==='offline')throw Error();return state==='missing'?'':'ars-drive: drive\nars-encrypted: crypt';},
   recoveryOnlyConnection:async()=>state==='recovery',assertCloudUploadAllowed:async()=>{},firstCloudBackupVerified:async()=>true,
   databaseWriteHealthy:true,pool:{query:async()=>{writes++;if(state==='sql')throw Error('unconfirmed');}}};
  Function(...Object.keys(deps),stripTypeScriptTypes('let manualBackupRunning=false,writerActivityEpoch=0;\n'+route))(...Object.values(deps));
  const res=Object.assign(new EventEmitter(),{req:{body:{confirmation:'ENABLE DAILY BACKUP'},method:'POST',route:{path:'/api/backup/cloud-schedule'}},statusCode:200,set(){},status(n){this.statusCode=n;return this;},json(b){this.body=b;}});
  tracker.queued(res);tracker.admitted(res);bindAdmittedDesktopResponse(res,tracker,k=>c.enter(k));
  await run(res.req,res);res.emit('finish');
  assert.equal(writes,['sql','ok'].includes(state)?1:0);
  assert.equal(res.statusCode,state==='ok'?200:state==='sql'?500:409);
  assert.equal(c.finishShutdown(true),state!=='sql');
 }
});

test('failed schedule lookup defers one cycle, with independent database uncertainty still blocking shutdown',async t=>{
 const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const stage=source.slice(source.indexOf('let lastCloudAttempt=0'),source.indexOf('// Fresh connection only:'));
 for(const fail of ['daily','frequent','recheck','database']){
  const f=fixture(t),c=f.create();c.startupFinished();
  let runs=0,checks=0,paused=true;
  const deps={installedBackupMode:()=>true,shutdownRequested:false,databaseWriteHealthy:true,
   readInstalledCloudSchedule:async()=>{
    if(paused&&fail==='database'){c.enter('database')(false);throw Error('uncertain');}
    if(paused&&fail==='daily')throw Error('unavailable');return true;},
   fs:{promises:{lstat:async()=>{throw Object.assign(Error(),{code:'ENOENT'});}}},path,backupRoot:f.loc.runtime,
   installedCloudBackupDecision:()=>({run:!paused,reason:'current'}),recoveryColdStart:false,frequentIntervalMs:1000,
   readFrequentCloudSchedule:async()=>{if(++checks===(fail==='recheck'?2:1))throw Error('schedule unavailable');return true;},
   recentCloudAttemptCount:async()=>0,inspectBusinessBackupChanges:async()=>true,pool:{},frequentBackupDecision:()=>true,
   inspectInstalledBackupStorage:async()=>({capacity:{allowed:true}}),interruptedWriteRequiresReview:false,
   registeredDesktopNeedsWriterCheck:()=>false,writerHeartbeatRetrying:false,recoveryBusinessAllowed:()=>true,
   backupChangeObservationAllowed:()=>true,installedCloudRun:async()=>{runs++;}};
  const run=Function(...Object.keys(deps),stripTypeScriptTypes('let manualBackupRunning=false,writerActivityEpoch=0;\n'+stage)+'\nreturn dailyInstalledCloudBackup;')(...Object.values(deps));
  const finish=c.enter('background');await run();finish(true);assert.equal(runs,0);
  if(fail!=='database'){paused=false;const next=c.enter('background');await run();next(true);assert.equal(runs,1);}
  assert.equal(c.finishShutdown(true),fail!=='database');
 }
});
test('only the original isolated checkout can retain a busy proof until crash review',t=>{
 const f=fixture(t),cp=f.create();cp.startupFinished();
 const owner={open:true},id='b11243ec-891b-4891-806d-30bc9227a853',fingerprint='c'.repeat(64);
 const end=cp.enter('request');
 assert.equal(cp.markCheckout(owner,id,fingerprint,'shop','a@example.invalid'),true);
 const database=cp.enter('database',owner);
 const proof=observeDesktopRestartEvidence(f.loc,f.project,f.binding.version);
 assert.equal(proof.checkout.id,id);assert.equal(proof.phase,'busy');assert.equal(proof.startupAllowed,false);
 assert.equal(cp.checkoutDigest(owner),proof.checkpointDigest);assert.equal(cp.checkoutDigest({open:true}),undefined);
 assert.throws(f.inspect,{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
 assert.ok(!fs.readFileSync(f.file,'utf8').includes('a@example.invalid'));
 const other=cp.enter('database',{open:true});
 assert.equal(cp.checkoutDigest(owner),undefined);
 assert.equal(observeDesktopRestartEvidence(f.loc,f.project,f.binding.version).checkout,undefined);
 other();database();end();assert.equal(f.inspect().phase,'idle');
});

test('a missing primary can use only the matching settled reserve after sleep or restart',t=>{
 for(const state of ['idle','drained','busy','startup','fault','intent','changed','other','absent']){
  const f=fixture(t),c=f.create();
  if(state!=='startup')c.startupFinished();
  if(state==='drained')assert.equal(c.finishShutdown(true),true);
  if(state==='busy')c.enter('request');
  if(state==='fault')c.enter('database')(false);
  if(state==='intent')fs.writeFileSync(path.join(f.loc.control,'commit-intent-pending'),'{}');
  const reserve=f.file+'.reserve',original=fs.readFileSync(f.file);
  assert.deepEqual(fs.readFileSync(reserve),original);
  if(state==='changed')fs.writeFileSync(f.file,'{}');
  else fs.unlinkSync(f.file);
  if(state==='other')f.write(reserve,{...JSON.parse(original),pid:999});
  if(state==='absent')fs.unlinkSync(reserve);
  if(state==='idle'||state==='drained'){
   const checked=f.inspect();
   assert.equal(checked.phase,state);assert.equal(checked.checkpointDigest,digest(original));
   assert.equal(checked.checkpointName,path.basename(reserve));
   if(state==='idle'){
    assert.equal(c.peekSettledCheckpoint().checkpointDigest,digest(original));
    assert.deepEqual(fs.readFileSync(f.file),original);
    const done=c.enter('request');
    assert.equal(JSON.parse(fs.readFileSync(reserve)).phase,'busy');
    done();assert.equal(f.inspect().phase,'idle');
   }
  }else{
   assert.throws(f.inspect,state);
   assert.equal(c.peekSettledCheckpoint(),undefined,state);
  }
 }
});

test('daily upload rechecks consent and activity after asynchronous disk checks',async()=>{
 const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const stage=source.slice(source.indexOf('let lastCloudAttempt=0'),source.indexOf('// Fresh connection only:'));
 for(const cause of ['disabled','read-error','manual','unchanged']){
  let enabled=true,runs=0;
  const deps={installedBackupMode:()=>true,shutdownRequested:false,databaseWriteHealthy:true,
   readInstalledCloudSchedule:async()=>{if(!enabled&&cause==='read-error')throw Error('offline');return enabled;},
   fs:{promises:{lstat:async()=>{throw Object.assign(Error(),{code:'ENOENT'});}}},path,backupRoot:'fixture',
   installedCloudBackupDecision:()=>({run:true,reason:'first-backup'}),frequentIntervalMs:1000,
   inspectInstalledBackupStorage:async()=>{
    if(cause==='manual')bump();
    if(cause==='disabled'||cause==='read-error')enabled=false;
    return {capacity:{allowed:true}};
   },interruptedWriteRequiresReview:false,registeredDesktopNeedsWriterCheck:()=>false,writerHeartbeatRetrying:false,
   recoveryBusinessAllowed:()=>true,backupChangeObservationAllowed:()=>true,installedCloudRun:async()=>{runs++;}};
  const {run,bump}=Function(...Object.keys(deps),stripTypeScriptTypes('let manualBackupRunning=false,writerActivityEpoch=0n;\n'+stage)+'\nreturn {run:dailyInstalledCloudBackup,bump:()=>writerActivityEpoch++};')(...Object.values(deps));
  await run();assert.equal(runs,cause==='unchanged'?1:0,cause);
 }
});
