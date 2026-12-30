import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
import {prepareInstalledStartupHold} from '../scripts/installed-startup-evidence.mjs';
import {retainColdRestartAuthorization,finalizeInstalledRestart,inspectOperationalRelease} from '../scripts/installed-operational-restart.mjs';
import {observeLiveManagedDesktopBinding,captureManagedDesktopSessionBinding,inspectManagedDesktopRestartCheckpoint} from '../scripts/windows-managed-desktop-session-binding.mjs';
import {createDesktopSessionCheckpoint,checkpointName} from '../scripts/windows-desktop-session-checkpoint.mjs';
const intent={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64)},backup='c'.repeat(64),expected={database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
class Client extends EventEmitter{
 async connect(){}
 async end(){this.emit('end');}
 async query(sql){
  if(sql.includes('pg_control_system'))return {rows:[expected]};
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{acquired:true}]};
  if(sql.includes('count(DISTINCT objid)=2'))return {rows:[{owned:true}]};
  if(sql.includes('count(DISTINCT objid)'))return {rows:[{pid:300,started:'owner',database:expected.database,database_oid:expected.databaseOid,locks:3}]};
  if(sql.includes('current_database() AS name'))return {rows:[{name:expected.database}]};
  throw Error('Unexpected query '+sql);
 }
}
async function fixture(t,version='2.0.0'){
 // Windows runner TEMP may use an 8.3 alias; the journal requires the
 // actual native canonical path, not a short-name or junction spelling.
 const parent=process.platform==='win32'?fs.realpathSync.native(process.cwd()):fs.realpathSync(os.tmpdir());
 const state=fs.realpathSync.native(fs.mkdtempSync(path.join(parent,'ars-operational-restart-')));t.after(()=>fs.rmSync(state,{recursive:true,force:true}));
 const loc={state,control:path.join(state,'desktop-control'),runtime:path.join(state,'runtime'),platform:'win32'};
 const previous={project:path.join(state,'old'),version:'1.0.0',digest:intent.previous,serverDigest:'e'.repeat(64)},release={project:path.join(state,'prepared-releases',version),version,digest:intent.candidate,serverDigest:createHash('sha256').update('selected server fixture').digest('hex')};
 const folder=path.join(state,'installed-update-recovery',intent.id);
 for(const d of [previous.project,release.project,loc.control,loc.runtime,path.join(loc.runtime,'uploads'),path.join(loc.runtime,'backups'),path.join(folder,'journal')])fs.mkdirSync(d,{recursive:true});
 fs.mkdirSync(path.join(release.project,'dist'));
 fs.writeFileSync(path.join(release.project,'dist','server.cjs'),'selected server fixture');
 fs.writeFileSync(path.join(release.project,'package.json'),JSON.stringify({version:release.version}));
 const put=(p,r)=>fs.writeFileSync(p,JSON.stringify(r));
 put(path.join(loc.control,'installed-selected-release.json'),{schema:1,kind:'installed-release-pointer',...release,activationAllowed:false});
 put(path.join(folder,'release-binding.json'),{schema:1,kind:'installed-release-binding',id:intent.id,previous,candidate:release,activationAllowed:false});
 put(path.join(loc.control,'database-binding.json'),{schema:1,activationAllowed:false,...expected,volume:'ars-windows-pilot_pilot_pgdata',port:5433,project:'ars-windows-pilot',context:'desktop-linux',endpoint:'npipe://test'});
 fs.writeFileSync(path.join(loc.runtime,'.env.local'),'fixture');
 for(const n of ['maintenance.json','maintenance-shutdown.json'])fs.writeFileSync(path.join(loc.control,n),n);
 prepareInstalledStartupHold(loc,intent,'INSTALL VERIFIED UPDATE');
 const digestFile=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
 const desktopSid='S-1-5-21-123';
 put(path.join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:previous.project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
 put(path.join(state,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project:previous.project,runtime:loc.runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:digestFile(path.join(loc.control,'database-binding.json')),installationIdentityDigest:digestFile(path.join(state,'installation-identity.json'))});
 const scope={owner:{pid:100,started:'old-owner',database:expected.database,databaseOid:expected.databaseOid},signal:new AbortController().signal,assertActive:async()=>true};
 const store=await openInstalledUpdateJournal(path.join(folder,'journal'),scope.assertActive);
 let journal=await store.initialize({...intent,backup},'PREPARE VERIFIED UPDATE JOURNAL');
 for(const phase of ['switching','candidate-selected','candidate-ready','committing','completed']){await store.appendJournal(journal,{...journal,phase});journal=await store.readJournal();}
 const proof={id:intent.id,revision:journal.revision,status:journal.phase,digest:release.digest,processPid:4321,activationAllowed:false};
 const args={loc,id:intent.id,expected,assertMutex:async()=>true,assertStopped:async()=>true,verifyRelease:async()=>true,verifyBackup:async()=>true,confirmation:'RESTART VERIFIED INSTALLED RELEASE'};
 return {state,loc,folder,args,release,receipt:()=>retainColdRestartAuthorization(loc,{journal,proof,scope,release,assertStopped:async()=>true}),finalize:extra=>finalizeInstalledRestart({...args,client:new Client(),...extra})};
}

async function managedSession(t,version){
 const f=await fixture(t,version);
 await f.receipt();await f.finalize();
 const {loc,release}=f,client=new Client(),pipe='ars-pos-'+'1'.repeat(32),pid=421,startedUtc='639000000000000000';
 const capture=()=>captureManagedDesktopSessionBinding(client,loc,release.project,release.version);
 const binding=await capture();
 const record=path.join(loc.control,'instance.json'),file=path.join(loc.control,checkpointName(pipe));
 fs.writeFileSync(record,JSON.stringify({schema:1,pid,pipe,startedUtc,project:release.project,protectedSecret:'synthetic'}));
 const inspect=()=>inspectManagedDesktopRestartCheckpoint(client,loc,release.project,release.version);
 const create=()=>createDesktopSessionCheckpoint({file,identity:{...binding,pid,pipe},mayIdle:()=>true});
 return {...f,capture,binding,record,file,inspect,create};
}
test('managed release binds durable checkpoint to registration and exact completed release',async t=>{
 const f=await managedSession(t);
 assert.equal(f.binding.releaseDigest,intent.candidate);
 await assert.rejects(f.inspect,{code:'ENOENT'});
 const c=f.create();await assert.rejects(f.inspect,/settlement/);
 c.startupFinished();assert.equal((await f.inspect()).phase,'idle');
 const settle=c.enter();await assert.rejects(f.inspect,/unsettled/);settle();
 assert.equal(c.finishShutdown(true),true);assert.equal((await f.inspect()).phase,'drained');
});
test('managed checkpoint refuses wrong release or changed selected evidence',async t=>{
 const f=await managedSession(t),c=f.create();c.startupFinished();
 const pointer=path.join(f.loc.control,'installed-selected-release.json'),original=fs.readFileSync(pointer);
 fs.writeFileSync(pointer,JSON.stringify({...JSON.parse(original),digest:'f'.repeat(64)}));
 await assert.rejects(f.inspect,/Selected Windows release mismatch/);
 fs.writeFileSync(pointer,original);
 fs.writeFileSync(path.join(f.loc.runtime,'.env.local'),'changed');
 await assert.rejects(f.inspect,/receipt differs/);
});
test('managed checkpoint keeps pending commit and writer incident fail closed',async t=>{
 const f=await managedSession(t),c=f.create();c.startupFinished();
 const intentPath=path.join(f.loc.control,'commit-intent-retained.json');fs.writeFileSync(intentPath,'{}');
 await assert.rejects(f.inspect,/Separate recovery evidence/);fs.unlinkSync(intentPath);
 fs.writeFileSync(path.join(f.loc.runtime,'.ars-writer-loss.json'),'{}');
 await assert.rejects(f.inspect,/incident blocks restart/);
});
test('managed binding refuses absent startup gate or wrong physical database',async t=>{
 const f=await managedSession(t);
 const {loc,release}=f;
 await assert.rejects(captureManagedDesktopSessionBinding({query:async()=>({rows:[{owned:false}]})},loc,release.project,release.version),/gate and writer unavailable/);
 const client=new Client(),base=client.query.bind(client);
 client.query=async sql=>sql.includes('pg_control_system')?{rows:[{...expected,databaseOid:'999'}]}:base(sql);
 await assert.rejects(captureManagedDesktopSessionBinding(client,loc,release.project,release.version),/database identity differs/);
});
test('managed reboot never treats a faulted, torn or mismatched prior instance as settled',async t=>{
 const f=await managedSession(t),c=f.create();c.startupFinished();
 const original=fs.readFileSync(f.file),instance=fs.readFileSync(f.record);
 fs.writeFileSync(f.record,JSON.stringify({...JSON.parse(instance),pid:999}));
 await assert.rejects(f.inspect,/settlement/);
 fs.writeFileSync(f.record,instance);
 fs.writeFileSync(f.file,'{"phase":"idle"}');
 await assert.rejects(f.inspect,/settlement/);
 fs.writeFileSync(f.file,original);
 c.enter()(false);
 await assert.rejects(f.inspect,/unsettled/);
 assert.equal(c.finishShutdown(true),false);
});
test('selected startup admits managed activity only after binding, and native review authenticates before archival',()=>{
 const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const begin=source.slice(source.indexOf('async function startServer()'),source.indexOf('let recoveryInitializationBoundary=0'));
 assert.ok(begin.indexOf('await acquireSingleWriterLease()')<begin.indexOf('await captureManagedDesktopSessionBinding'));
 assert.ok(begin.indexOf('await captureManagedDesktopSessionBinding')<begin.indexOf('desktopCheckpoint=createDesktopSessionCheckpoint'));
 assert.match(source,/if\(desktopCheckpoint&&hasLiveDesktopBinding\(\)&&singleWriterLease\)/);
 assert.match(source,/if\(firstLoss&&desktopCheckpoint&&hasLiveDesktopBinding\(\)\)/);
 const launcher=fs.readFileSync(new URL('../scripts/start-local.ps1',import.meta.url),'utf8');
 assert.match(launcher,/Complete-ArsVerifiedDesktopRestart .* -Managed:\$versionedRestart/);
 const review=fs.readFileSync(new URL('../scripts/windows-desktop-restart-review.ps1',import.meta.url),'utf8');
 assert.ok(review.indexOf('Get-ArsInstalledReleaseReview $Project')<review.indexOf('& $reviewNode $reviewEntry'));
 assert.ok(review.indexOf('Managed restart evidence changed.')<review.indexOf('[IO.File]::Move($recordPath,$archive)'));
 assert.match(review,/Get-ArsRegisteredPermanentRuntime \$registeredProject \$State/);
 const cli=fs.readFileSync(new URL('../scripts/windows-managed-desktop-restart-review.mjs',import.meta.url),'utf8');
 assert.match(cli,/withMaintenanceSession\(c,.*withMaintenanceTableFence\(c,scope,.*withExclusiveDesktopReview/);
 assert.doesNotMatch(cli,/renameSync|unlinkSync|writeFileSync|verifyPinnedFinalBackup/);
});

test('live selected release needs this process startup proof and unchanged terminal evidence',async t=>{
 const {loc,release,binding,folder}=await managedSession(t);
 const observe=prior=>observeLiveManagedDesktopBinding(loc,release.project,release.version,prior,true);
 assert.equal(observe(binding),binding);
 assert.throws(()=>observe({...binding}),/changed/);
 fs.appendFileSync(path.join(folder,'release-binding.json'),' ');
 assert.throws(()=>observe(binding),/changed/);
});

for(const version of ['1.1.10','1.1.18'])test(version+' held managed timeout is checked against its own release without granting restart',async t=>{
 const {readTimeoutEvidence}=await import('../scripts/windows-held-timeout-review.mjs');
 const {compareHeldDesktopBinding}=await import('../scripts/windows-managed-desktop-session-binding.mjs');
 const {inspectWriterLoss}=await import('../scripts/writer-loss-inspection.mjs');
 const {retainWriterLossObservation}=await import('../scripts/writer-loss-activity-observation.mjs');
 const {drainIncidentSession}=await import('../scripts/writer-loss-drain.mjs');
 const f=await managedSession(t,version),{loc,binding}=f;
 const checkpoint=f.create();
 checkpoint.startupFinished();
 checkpoint.enter('background');
 checkpoint.invalidate();
 const {pid,pipe}=JSON.parse(fs.readFileSync(f.record));
 const write=(file,record)=>fs.writeFileSync(file,JSON.stringify(record));
 const marked=path.join(loc.runtime,'.ars-writer-loss.json'),recordedAt=new Date().toISOString();
 write(marked,{schema:1,reason:'writer-lease-lost',pid,reconciliationRequired:true,recordedAt});
 const incident=await inspectWriterLoss(loc.runtime);
 retainWriterLossObservation(loc.runtime,pid,{activity:'unsettled-or-unknown'});
 const cause=path.join(loc.control,'session-diagnostic-'+pipe.slice(8)+'-writer-cause.json');
 const report={schema:1,kind:'windows-writer-failure-diagnostic',pid,pipe,
  checkpointDigest:createHash('sha256').update(fs.readFileSync(f.file)).digest('hex'),
  origin:'commit',classification:'query-read-timeout',recordedAt,startupGateHeld:false,
  startupAllowed:false,recoveryAllowed:false};
 write(cause,report);
 const read=()=>readTimeoutEvidence(loc,incident,binding.project,version);
 assert.throws(read);
 await drainIncidentSession(loc.runtime,pid,incident.incidentDigest,{drainPool:async()=>{},closeWriter:async()=>{}});
 assert.deepEqual(read().binding,binding);
 assert.throws(()=>readTimeoutEvidence(loc,incident,binding.project,version==='1.1.10'?'1.1.18':'1.1.10'));
 const compare=()=>compareHeldDesktopBinding(loc,read().binding,async()=>true);
 assert.equal(await compare(),true);
 await assert.rejects(f.inspect,/incident/);
 await assert.rejects(compareHeldDesktopBinding(loc,binding,async()=>false));
 for(const change of [{origin:'heartbeat'},{pid:42},{classification:'transport'},{pipe:'other'},
  {checkpointDigest:'0'.repeat(64)},{beforeLoss:{}},{recordedAt:'invalid'},{startupGateHeld:true},{recoveryAllowed:true}]){
  write(cause,{...report,...change});assert.throws(read);
 }
 write(cause,report);
 for(const [dir,name] of [[loc.control,'commit-intent-late'],[loc.control,'maintenance.json'],
    [loc.runtime,'.ars-writer-cold-start.json'],[loc.runtime,'.ars-support-review.json']]){
  const file=path.join(dir,name);
  write(file,{});await assert.rejects(async()=>compare());fs.unlinkSync(file);
 }
 assert.equal(await compare(),true);
 fs.appendFileSync(path.join(loc.control,'installed-selected-release.json'),' ');
 await assert.rejects(compare());
 fs.appendFileSync(f.file+'.reserve',' ');
 assert.throws(read);
 assert.deepEqual(await inspectWriterLoss(loc.runtime),incident);
});
