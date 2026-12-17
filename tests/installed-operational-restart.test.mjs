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
import {readWindowsUpdateStatus} from '../scripts/windows-update-status.mjs';
const intent={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64)},backup='c'.repeat(64),expected={database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
class Client extends EventEmitter{
 async connect(){}
 async end(){this.emit('end');}
 async query(sql){
  if(sql.includes('pg_control_system'))return {rows:[expected]};
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{acquired:true}]};
  if(sql.includes('count(DISTINCT objid)'))return {rows:[{pid:300,started:'owner',database:expected.database,database_oid:expected.databaseOid,locks:3}]};
  if(sql.includes('current_database() AS name'))return {rows:[{name:expected.database}]};
  throw Error('Unexpected query '+sql);
 }
}
async function fixture(t){
 const state=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'ars-operational-restart-')));t.after(()=>fs.rmSync(state,{recursive:true,force:true}));
 const loc={state,control:state,runtime:path.join(state,'runtime'),platform:'win32'};
 const previous={project:path.join(state,'old'),version:'1.0.0',digest:intent.previous,serverDigest:'e'.repeat(64)},release={project:path.join(state,'prepared-releases','2.0.0'),version:'2.0.0',digest:intent.candidate,serverDigest:createHash('sha256').update('selected server fixture').digest('hex')};
 const folder=path.join(state,'installed-update-recovery',intent.id);
 for(const d of [previous.project,release.project,loc.runtime,path.join(folder,'journal')])fs.mkdirSync(d,{recursive:true});
 fs.mkdirSync(path.join(release.project,'dist'));
 fs.writeFileSync(path.join(release.project,'dist','server.cjs'),'selected server fixture');
 fs.writeFileSync(path.join(release.project,'package.json'),JSON.stringify({version:release.version}));
 const put=(p,r)=>fs.writeFileSync(p,JSON.stringify(r));
 put(path.join(state,'installed-selected-release.json'),{schema:1,kind:'installed-release-pointer',...release,activationAllowed:false});
 put(path.join(folder,'release-binding.json'),{schema:1,kind:'installed-release-binding',id:intent.id,previous,candidate:release,activationAllowed:false});
 put(path.join(state,'database-binding.json'),{schema:1,activationAllowed:false,...expected,volume:'ars-windows-pilot_pilot_pgdata',port:5433});
 fs.writeFileSync(path.join(loc.runtime,'.env.local'),'fixture');
 for(const n of ['maintenance.json','maintenance-shutdown.json'])fs.writeFileSync(path.join(state,n),n);
 prepareInstalledStartupHold(loc,intent,'INSTALL VERIFIED UPDATE');
 const scope={owner:{pid:100,started:'old-owner',database:expected.database,databaseOid:expected.databaseOid},signal:new AbortController().signal,assertActive:async()=>true};
 const store=await openInstalledUpdateJournal(path.join(folder,'journal'),scope.assertActive);
 let journal=await store.initialize({...intent,backup},'PREPARE VERIFIED UPDATE JOURNAL');
 for(const phase of ['switching','candidate-selected','candidate-ready','committing','completed']){await store.appendJournal(journal,{...journal,phase});journal=await store.readJournal();}
 const proof={id:intent.id,revision:journal.revision,status:journal.phase,digest:release.digest,processPid:4321,activationAllowed:false};
 const args={loc,id:intent.id,expected,assertMutex:async()=>true,assertStopped:async()=>true,verifyRelease:async()=>true,verifyBackup:async()=>true,confirmation:'RESTART VERIFIED INSTALLED RELEASE'};
 return {state,loc,folder,args,receipt:()=>retainColdRestartAuthorization(loc,{journal,proof,scope,release,assertStopped:async()=>true}),finalize:extra=>finalizeInstalledRestart({...args,client:new Client(),...extra})};
}
test('terminal restart retains the exact markers and only then permits selected release',async t=>{
 const f=await fixture(t);
 await assert.rejects(inspectOperationalRelease(f.loc,async()=>true),/no operational authorization/);
 await f.receipt();await assert.rejects(f.finalize({verifyBackup:async()=>false}),/backup unavailable/);
 assert.ok(fs.existsSync(path.join(f.state,'installed-update-pending.json')));
 const result=await f.finalize();assert.equal(result.status,'restart-authorized');assert.equal(result.operationalReady,false);
 assert.equal(fs.existsSync(path.join(f.state,'installed-update-pending.json')),false);
 for(const n of ['maintenance.json','maintenance-shutdown.json','installed-update-pending.json'])assert.ok(fs.existsSync(path.join(f.folder,'closed-'+n)));
 assert.equal((await inspectOperationalRelease(f.loc,async()=>true)).release.digest,intent.candidate);
 assert.equal((await f.finalize()).operationalReady,false);
});
test('interrupted marker closure resumes only from exact retained evidence',async t=>{
 const f=await fixture(t);await f.receipt();
 const marker=path.join(f.state,'maintenance-shutdown.json'),saved=path.join(f.folder,'closed-maintenance-shutdown.json');
 fs.copyFileSync(marker,saved);fs.unlinkSync(marker);
 fs.appendFileSync(saved,'changed');
 await assert.rejects(f.finalize(),/evidence changed/);
 assert.ok(fs.existsSync(path.join(f.state,'installed-update-pending.json')));
 fs.writeFileSync(saved,'maintenance-shutdown.json');
 assert.equal((await f.finalize()).status,'restart-authorized');
 fs.writeFileSync(path.join(f.state,'repair-interrupted.json'),'incident');
 await assert.rejects(inspectOperationalRelease(f.loc,async()=>true),/Unrelated recovery/);
});

test('cold recovery and signed support markers block ordinary installed release resolution',async t=>{
 const f=await fixture(t);await f.receipt();await f.finalize();
 const cold=path.join(f.loc.runtime,'.ars-writer-cold-start.json');
 fs.writeFileSync(cold,'{}');
 await assert.rejects(inspectOperationalRelease(f.loc,async()=>true),/Unrelated recovery/);
 await assert.rejects(inspectOperationalRelease(f.loc,async()=>true,'a'.repeat(64)),/awaits native/);
 fs.unlinkSync(cold);
 await assert.rejects(inspectOperationalRelease(f.loc,async()=>true,'a'.repeat(64)),/Unrelated recovery/);
 fs.writeFileSync(path.join(f.loc.runtime,'.ars-support-review.json'),'{}');
 await assert.rejects(inspectOperationalRelease(f.loc,async()=>true),/Unrelated recovery/);
});

test('maintenance update status follows the authorized selected version across updates and rejects interrupted selection',async t=>{
 const f=await fixture(t);
 const previous=path.join(f.state,'old'),candidate=path.join(f.state,'prepared-releases','2.0.0');
 fs.writeFileSync(path.join(previous,'package.json'),JSON.stringify({version:'1.0.0'}));
 fs.writeFileSync(path.join(candidate,'package.json'),JSON.stringify({version:'2.0.0'}));
 const check=async(state,project,platform,version)=>{
  assert.equal(state,f.state);assert.equal(project,previous);assert.equal(platform,'windows');assert.equal(version,'2.0.0');
  return {state:'available',version:'2.0.1'};
 };
 const args={state:f.state,project:previous,loc:f.loc,check};
 await assert.rejects(readWindowsUpdateStatus(args),/Interrupted update requires recovery review/);
 await f.receipt();await f.finalize();
 const offered=await readWindowsUpdateStatus(args);
 assert.equal(offered.installedVersion,'2.0.0');assert.equal(offered.version,'2.0.1');assert.equal(offered.installationEnabled,false);
 assert.equal((await readWindowsUpdateStatus({...args,check:async()=>({state:'available',version:'1.0.1'})})).state,'unavailable');
 fs.writeFileSync(path.join(candidate,'package.json'),JSON.stringify({version:'2.0.2'}));
 await assert.rejects(readWindowsUpdateStatus(args),/Selected package version differs/);
 fs.writeFileSync(path.join(candidate,'package.json'),JSON.stringify({version:'2.0.0'}));
 const pending=path.join(f.loc.control,'installed-update-pending.json');
 const interrupted=await readWindowsUpdateStatus({...args,check:async()=>{fs.writeFileSync(pending,'{}');return {state:'available',version:'2.0.1'};}});
 assert.equal(interrupted.state,'unavailable');assert.equal(interrupted.installationEnabled,false);
 assert.ok(fs.existsSync(pending),'Read-only status must never clear an update hold');
});

test('next update preserves recovered database identity and retires only its exact prior cloud receipt',async t=>{
 const f=await fixture(t);await f.receipt();
 const recoveryId='12345678-1234-4123-8123-123456789abc',folder=path.join(f.state,'cloud-recovery-rollback',recoveryId);
 fs.mkdirSync(folder,{recursive:true});
 const previous=JSON.parse(fs.readFileSync(path.join(f.folder,'release-binding.json'),'utf8')).previous;
 const cloud={schema:1,kind:'windows-cloud-operational-restart',recoveryId,project:previous.project,runtime:f.loc.runtime,version:previous.version,serverDigest:previous.serverDigest,database:expected,operationalReady:false};
 const raw=Buffer.from(JSON.stringify(cloud)+'\n');
 const live=path.join(f.state,'cloud-operational-restart.json');
 fs.writeFileSync(live,raw);
 fs.writeFileSync(path.join(folder,'cloud-operational-restart.json'),raw);
 await assert.rejects(f.finalize(),/continuity was not retained/);
 const {createHash}=await import('node:crypto');
 const transfer={schema:1,kind:'cloud-update-continuity',id:intent.id,previous:intent.previous,candidate:intent.candidate,recoveryId,database:expected,receiptDigest:createHash('sha256').update(raw).digest('hex'),activationAllowed:false};
 fs.writeFileSync(path.join(f.folder,'previous-cloud-operational-restart.json'),raw);
 fs.writeFileSync(path.join(f.folder,'cloud-update-continuity.json'),JSON.stringify({...transfer,database:{...expected,databaseOid:'9999'}}));
 await assert.rejects(f.finalize(),/continuity differs/);
 fs.writeFileSync(path.join(f.folder,'cloud-update-continuity.json'),JSON.stringify(transfer));
 await assert.rejects(f.finalize({verifyBackup:async()=>false}),/backup unavailable/);
 assert.ok(fs.existsSync(live));
 fs.appendFileSync(live,'changed');
 await assert.rejects(f.finalize(),/authorization changed/);
 fs.writeFileSync(live,raw);
 const result=await f.finalize();
 assert.equal(result.status,'restart-authorized');
 assert.equal(fs.existsSync(live),false);
 assert.deepEqual(fs.readFileSync(path.join(f.folder,'previous-cloud-operational-restart.json')),raw);
 const selected=await inspectOperationalRelease(f.loc,async()=>true);
 assert.deepEqual(selected.database,expected);
 assert.equal(selected.release.digest,intent.candidate);
 assert.equal((await f.finalize()).status,'restart-authorized');
 fs.writeFileSync(live,raw);
 await assert.rejects(f.finalize(),/Unrecognized interrupted restart closure/);
});

test('cloud backup binding distinguishes original registered installation from a verified updated application',async t=>{
 const f=await fixture(t);await f.receipt();await f.finalize();
 // Use the real control layout for this test; the older restart fixture
 // intentionally uses a flat control directory.
 const control=path.join(f.state,'desktop-control');
 fs.mkdirSync(control);
 for(const name of ['installed-selected-release.json','installed-operational-release.json','database-binding.json'])fs.renameSync(path.join(f.state,name),path.join(control,name));
 f.loc.control=control;
 const {readCloudFinalBackupBinding,readRegisteredFinalBackupBinding}=await import('../scripts/windows-final-backup-binding.mjs');
 const original=path.join(f.state,'old'),selected=path.join(f.state,'prepared-releases','2.0.0');
 const hash=b=>createHash('sha256').update(b).digest('hex');
 const raw=x=>Buffer.from(JSON.stringify(x)+'\n');
 const installation=raw({schema:1,kind:'windows-installation-identity-observation',installation:original,desktopSid:'S-1-5-21-123',runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
 fs.writeFileSync(path.join(f.state,'installation-identity.json'),installation);
 const binding=fs.readFileSync(path.join(f.loc.control,'database-binding.json'));
 fs.writeFileSync(path.join(f.state,'runtime-registration.json'),raw({schema:1,kind:'windows-fresh-runtime-registration',project:original,runtime:f.loc.runtime,desktopSid:'S-1-5-21-123',originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:hash(binding),installationIdentityDigest:hash(installation)}));
 const hold={schema:1,project:selected,pid:1234,startedUtc:'123456789',requestedAt:'2026-12-01T00:00:00Z',shutdownVerified:false,activationApproved:false};
 const proof={...hold,shutdownVerified:true,completedAt:'2026-12-01T00:00:01Z'};
 fs.writeFileSync(path.join(f.loc.control,'maintenance.json'),raw(hold));
 fs.writeFileSync(path.join(f.loc.control,'maintenance-shutdown.json'),raw(proof));
 const maintenance=hash(raw(hold)).toUpperCase()+':'+hash(raw(proof)).toUpperCase(),config=hash(fs.readFileSync(path.join(f.loc.runtime,'.env.local'))).toUpperCase();
 const args=[original,f.loc,maintenance,config,async()=>true];
 const observed=await readCloudFinalBackupBinding(...args);
 assert.equal(observed.runtimeBinding.runtime,f.loc.runtime);
 assert.equal(observed.release.project,selected);
 assert.equal(observed.release.prior.mode,'managed-release');
 assert.throws(()=>readRegisteredFinalBackupBinding(original,f.loc,maintenance,config),/dedicated recovery workflow/);
 await assert.rejects(readCloudFinalBackupBinding(original,f.loc,maintenance,config,async()=>false),/protection lost/);
 const server=path.join(selected,'dist','server.cjs');
 fs.writeFileSync(server,'changed executable');
 await assert.rejects(readCloudFinalBackupBinding(...args),/selected release differs/);
 fs.writeFileSync(server,'selected server fixture');
 fs.writeFileSync(path.join(f.loc.control,'maintenance.json'),raw({...hold,project:original}));
 await assert.rejects(readCloudFinalBackupBinding(...args),/Matching ordinary shutdown evidence required/);
});

test('stable Windows launch resolution binds exact selected package and executable before returning',async t=>{
 const {resolveWindowsLaunchSelection}=await import('../scripts/resolve-installed-operational-release.mjs');
 const f=await fixture(t);
 await assert.rejects(resolveWindowsLaunchSelection(f.loc),/no operational authorization/);
 await f.receipt();await f.finalize();
 const project=path.join(f.state,'prepared-releases','2.0.0');
 const server=path.join(project,'dist','server.cjs'),pkg=path.join(project,'package.json');
 const selection=await resolveWindowsLaunchSelection(f.loc);
 assert.deepEqual(selection,{managed:true,project,runtime:f.loc.runtime,version:'2.0.0',serverDigest:createHash('sha256').update('selected server fixture').digest('hex')});
 assert.deepEqual(await resolveWindowsLaunchSelection(f.loc,{maintenance:true}),{schema:1,kind:'maintenance-release-observation',...selection,digest:intent.candidate,executionAllowed:false});
 await assert.rejects(resolveWindowsLaunchSelection(f.loc,{maintenance:true,coldAuthorizationDigest:'a'.repeat(64)}),/Windows launch selection review required/);
 fs.writeFileSync(pkg,JSON.stringify({version:'2.0.1'}));
 await assert.rejects(resolveWindowsLaunchSelection(f.loc),/Selected package version differs/);
 fs.writeFileSync(pkg,JSON.stringify({version:'2.0.0'}));
 fs.writeFileSync(server,'changed server');
 await assert.rejects(resolveWindowsLaunchSelection(f.loc),/Selected executable digest differs/);
 await assert.rejects(resolveWindowsLaunchSelection(f.loc,{maintenance:true}),/Selected executable digest differs/);
 fs.writeFileSync(server,'selected server fixture');
 const marker=path.join(f.loc.runtime,'.ars-writer-loss.json');
 fs.writeFileSync(marker,'retained incident');
 await assert.rejects(resolveWindowsLaunchSelection(f.loc),/Unrelated recovery/);
 assert.equal(fs.readFileSync(marker,'utf8'),'retained incident');
 fs.unlinkSync(marker);
 assert.deepEqual(await resolveWindowsLaunchSelection(f.loc),selection);
});

test('launcher, maintenance status and coordinator agree on the authorized current release',async t=>{
 const {resolveWindowsLaunchSelection}=await import('../scripts/resolve-installed-operational-release.mjs');
 const {resolveCurrentInstalledRelease}=await import('../scripts/installed-coordinator-preflight.mjs');
 const f=await fixture(t);
 const original=path.join(f.state,'old'),project=path.join(f.state,'prepared-releases','2.0.0');
 fs.writeFileSync(path.join(original,'package.json'),JSON.stringify({version:'1.0.0'}));
 await assert.rejects(resolveCurrentInstalledRelease(f.loc,original,async()=>true),/no operational authorization/);
 await f.receipt();await f.finalize();
 const selected=await resolveWindowsLaunchSelection(f.loc,{maintenance:true});
 const prior=await resolveCurrentInstalledRelease(f.loc,original,async()=>true);
 assert.deepEqual(prior,{project,version:selected.version,digest:selected.digest,serverDigest:selected.serverDigest});
 await assert.rejects(resolveCurrentInstalledRelease(f.loc,original,async()=>false),/protection lost/);
 const args={state:f.state,project:original,loc:f.loc,check:async()=>({state:'available',version:'2.0.1'})};
 assert.equal((await readWindowsUpdateStatus(args)).installedVersion,prior.version);
 const server=path.join(project,'dist','server.cjs'),pkg=path.join(project,'package.json');
 fs.writeFileSync(pkg,JSON.stringify({version:'2.0.1'}));
 await assert.rejects(resolveCurrentInstalledRelease(f.loc,original,async()=>true),/Selected package version differs/);
 await assert.rejects(readWindowsUpdateStatus(args),/Selected package version differs/);
 fs.writeFileSync(pkg,JSON.stringify({version:'2.0.0'}));
 fs.writeFileSync(server,'altered');
 await assert.rejects(resolveCurrentInstalledRelease(f.loc,original,async()=>true),/Selected executable digest differs/);
 await assert.rejects(readWindowsUpdateStatus(args),/Selected executable digest differs/);
 fs.writeFileSync(server,'selected server fixture');
 const result=await readWindowsUpdateStatus({...args,check:async()=>{fs.writeFileSync(server,'altered during feed check');return {state:'available',version:'2.0.1'};}});
 assert.equal(result.state,'unavailable');
 assert.equal(fs.readFileSync(server,'utf8'),'altered during feed check');
});
test('managed receipt refuses Step 31C drift before launch and preserves prior session evidence',async t=>{
 const {resolveWindowsLaunchSelection}=await import('../scripts/resolve-installed-operational-release.mjs');
 const f=await fixture(t);
 await f.receipt();
 await f.finalize();
 const selected=await resolveWindowsLaunchSelection(f.loc);
 const config=path.join(f.loc.runtime,'.env.local');
 const original=fs.readFileSync(config);
 const record=path.join(f.loc.control,'instance.json');
 fs.writeFileSync(record,'retained fixture',{flag:'wx'});
 const evidence=()=>fs.readdirSync(f.loc.control).sort().map(name=>{
  const p=path.join(f.loc.control,name);
  return [name,fs.lstatSync(p).isFile()?createHash('sha256').update(fs.readFileSync(p)).digest('hex'):null];
 });
 const before=evidence();
 fs.appendFileSync(config,'\r\nARS_MANAGED_MAIL_STAGING=true\r\nARS_MANAGED_MAIL_STAGING_ENROLLMENT=true\r\n');
 for(const maintenance of [false,true]){
  await assert.rejects(resolveWindowsLaunchSelection(f.loc,{maintenance}),{code:'ARS_CONFIG_REVIEW'});
  assert.deepEqual(evidence(),before);
 }
 fs.writeFileSync(config,original);
 assert.deepEqual(await resolveWindowsLaunchSelection(f.loc),selected);
 assert.deepEqual(evidence(),before);
});
