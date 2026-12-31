// Disposable native Windows CI only. Never connect to the installed shop DB.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import {pathToFileURL} from 'node:url';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {readWriterLossObservation} from './writer-loss-activity-observation.mjs';
import {reviewDrainedIdleIncident} from './windows-idle-incident-review.mjs';
import {makeIdleIncidentBaseline} from './idle-incident-baseline.mjs';
import {retainProtectedIdleObservation,assertRetainedIdleObservation} from './idle-incident-retention.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,fingerprintRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {verifyDesktopSessionDatabase,readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from 'pg';
import {checkpointName,inspectDesktopRestartCheckpoint} from './windows-desktop-session-checkpoint.mjs';
import {reviewDesktopRestartUnderProtection} from './windows-desktop-restart-protection.mjs';
import {verifyInstalledRelease} from './verify-installed-release-readiness.mjs';
const env=process.env;
if(process.platform!=='win32'||env.GITHUB_ACTIONS!=='true'||env.RUNNER_ENVIRONMENT!=='github-hosted'||env.RUNNER_OS!=='Windows'||process.argv.length!==4)throw Error('Disposable Windows CI only.');
const project=fs.realpathSync(process.argv[2]),root=fs.realpathSync(process.argv[3]),relative=path.relative(root,project);
if(!root.startsWith(fs.realpathSync(env.RUNNER_TEMP)+path.sep)||!path.basename(root).startsWith('ars-native-smoke-')||relative!=='app')throw Error('Unexpected native CI fixture location.');
const conn='postgresql://restore_admin@127.0.0.1:55433/hardware_pos_ars';
const createClient=()=>new Client({connectionString:conn,connectionTimeoutMillis:5000,query_timeout:15000});
const admin=()=>new Client({connectionString:conn.replace('/hardware_pos_ars','/postgres'),connectionTimeoutMillis:5000,query_timeout:15000});
const local=path.join(root,'desktop-reboot-local'),state=path.join(local,'RS Nextward','ARS Distributor'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime'),loc={platform:'win32',state,control,runtime};
for(const p of [control,path.join(runtime,'uploads'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const write=(p,r)=>{const raw=JSON.stringify(r);fs.writeFileSync(p,raw,{flag:'wx'});return sha(raw);};
const client=createClient();
let db;
try{
 await client.connect();
 db=(await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()")).rows[0];
 assert.equal(db.database,'hardware_pos_ars');
 assert.equal((await client.query("SELECT count(*)::int AS count FROM pg_tables WHERE schemaname='public'")).rows[0].count,0);
}finally{await client.end();}
const databaseBindingDigest=write(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,...db,port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'ci-only',endpoint:'npipe://ci-only'});
const desktopSid='S-1-5-21-123';
const installationIdentityDigest=write(path.join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
write(path.join(state,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
const jwt=randomUUID()+randomUUID();
fs.writeFileSync(path.join(runtime,'.env.local'),'DATABASE_URL='+conn+'\nJWT_SECRET='+jwt+'\n');
const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
const inspect=()=>inspectDesktopRestartCheckpoint(loc,project,version);
const record=path.join(control,'instance.json');
let child,exited,logs='',pendingRequest,activePipe,activeSecret;
async function until(check,message){
 for(let n=0;n<180;n++){
  if(await check())return;
  await delay(250);
 }
 throw Error(message);
}
function fixtureEnvironment(local,runtime,pipe,secret){
 const base=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|TEMP|TMP|USERPROFILE|HOME|COMSPEC|PATHEXT|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA)$/i.test(k)));
 return {...base,LOCALAPPDATA:local,APPDATA:local,ARS_RUNTIME_ROOT:runtime,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',DATABASE_URL:conn,JWT_SECRET:jwt,ARS_DESKTOP_SHUTDOWN_PIPE:'\\\\.\\pipe\\'+pipe,ARS_DESKTOP_SHUTDOWN_SECRET:secret};
}
async function start(context={local,runtime,control,loc,record}){
 const {local,runtime,control,loc,record}=context;
 const inspect=()=>inspectDesktopRestartCheckpoint(loc,project,version);
 const pipe='ars-pos-'+randomUUID().replaceAll('-',''),secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 activePipe=pipe;activeSecret=secret;
 child=spawn(process.execPath,[path.join(project,'dist','server.cjs')],{cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe'],env:fixtureEnvironment(local,runtime,pipe,secret)});
 exited=new Promise(resolve=>child.once('exit',resolve));
 child.on('error',e=>{logs+=e.message;});
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs=(logs+b).slice(-12000);});
 write(record,{schema:1,project,pid:child.pid,pipe,startedUtc:'638000000000000000',protectedSecret:'ci-only'});
 await until(async()=>{
  if(child.exitCode!==null||child.signalCode!==null)throw Error('Native checkpoint server exited: '+logs);
  try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}
 },'Native checkpoint server not ready: '+logs);
 await until(()=>{try{return inspect().phase==='idle';}catch{return false;}},'No idle checkpoint: '+logs);
 return path.join(control,checkpointName(pipe));
}
async function stopSynthetic(){
 if(child.exitCode===null&&child.signalCode===null)child.kill();
 await exited;
 child=null;
 const observer=admin();
 try{
  await observer.connect();
  await until(async()=>((await observer.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname='hardware_pos_ars' AND backend_type='client backend'")).rows[0].count===0),'Old fixture PostgreSQL sessions still active.');
 }finally{await observer.end();}
}
try{
 const firstFile=await start(),first=inspect();
 assert.equal(first.phase,'idle');
 // Terminate only our disposable child; this deliberately models abrupt
 // loss of the app process without pretending CI rebooted Windows.
 await stopSynthetic();
 const verified=await reviewDesktopRestartUnderProtection(createClient(),loc,project,version);
 assert.deepEqual(verified,first);
 const observer=createClient();
 try{await observer.connect();await assert.rejects(reviewDesktopRestartUnderProtection(createClient(),loc,project,version),/Other database clients/);}
 finally{await observer.end();}
 fs.renameSync(record,path.join(control,'ci-retained-instance.json'));
 const secondFile=await start();
 assert.notEqual(secondFile,firstFile);
 // A partial JSON body cannot reach a business handler. It must not turn
 // an otherwise settled desktop into an unresolved mutation.
 const idleBefore=readDesktopEvidence(secondFile);
 pendingRequest=http.request({hostname:'127.0.0.1',port:3000,path:'/api/auth/login',method:'POST',headers:{'Content-Type':'application/json','Content-Length':128}});
 pendingRequest.on('error',()=>{});
 pendingRequest.write('{');
 await delay(750);
 assert.equal(inspect().phase,'idle');
 pendingRequest.destroy();pendingRequest=null;
 await delay(250);
 assert.equal(inspect().phase,'idle');
 assert.equal(readDesktopEvidence(secondFile).digest,idleBefore.digest);
 // Preserve the stronger interruption acceptance: hold a real table lock
 // in this disposable fixture, then stop an admitted database operation.
 // No application test-only bypass or synthetic checkpoint edits.
 const locker=createClient();
 try{
  await locker.connect();
  await locker.query('BEGIN');
  await locker.query('LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE');
  pendingRequest=http.get({hostname:'127.0.0.1',port:3000,path:'/api/auth/setup-status'});
  pendingRequest.on('error',()=>{});
  pendingRequest.on('response',response=>response.resume());
  await until(async()=>{
   const busy=JSON.parse(fs.readFileSync(secondFile,'utf8')).phase==='busy';
   await locker.query('SELECT pg_stat_clear_snapshot()');
   const activity=await locker.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%SELECT EXISTS(SELECT 1 FROM users)%') AS waiting");
   return busy&&activity.rows[0]?.waiting===true;
  },'Admitted database request did not persist busy evidence.');
  if(child.exitCode===null&&child.signalCode===null)child.kill();
  await exited;
 }finally{
  try{await locker.query('ROLLBACK');}finally{await locker.end();}
 }
 await stopSynthetic();
 pendingRequest.destroy();pendingRequest=null;
 assert.throws(inspect,/not proven settled/);
 assert.equal(JSON.parse(fs.readFileSync(secondFile,'utf8')).phase,'busy');
 assert.equal(fs.existsSync(record),true);
 console.log('Native compiled Windows desktop: idle process loss verified; incomplete body never admitted; real interrupted database operation retained and restart rejected.');

 // A different private installation state preserves all earlier busy evidence.
 // Reuse only the disposable cluster/database, after all old sessions exit.
 const newLocal=path.join(root,'desktop-writer-loss-local');
 const newState=path.join(newLocal,'RS Nextward','ARS Distributor');
 const newControl=path.join(newState,'desktop-control'),newRuntime=path.join(newState,'runtime');
 const newLoc={platform:'win32',state:newState,control:newControl,runtime:newRuntime};
 const newRecord=path.join(newControl,'instance.json');
 for(const p of [newControl,path.join(newRuntime,'uploads'),path.join(newRuntime,'backups')])fs.mkdirSync(p,{recursive:true});
 fs.copyFileSync(path.join(control,'database-binding.json'),path.join(newControl,'database-binding.json'),fs.constants.COPYFILE_EXCL);
 fs.copyFileSync(path.join(state,'installation-identity.json'),path.join(newState,'installation-identity.json'),fs.constants.COPYFILE_EXCL);
 write(path.join(newState,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime:newRuntime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
 fs.copyFileSync(path.join(runtime,'.env.local'),path.join(newRuntime,'.env.local'),fs.constants.COPYFILE_EXCL);
 // This recovery rehearsal requires existing normalized business data.
 // Seed only the disposable fixture, before starting the incident session.
 // Never seed inside protected reconstruction or relax its nonempty guard.
 const fixtureProduct='writer-loss-ci-product',fixtureCustomer='writer-loss-ci-customer';
 const seed=createClient();
 try{
  await seed.connect();
  await seed.query('BEGIN');
  await seed.query("INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description) VALUES($1,'shop-main','Synthetic recovery pipe','WRITER-LOSS-CI-01','ARS','Hardware',50,100,8,2,'None','CI recovery fixture')",[fixtureProduct]);
  await seed.query("INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES($1,'shop-main','Synthetic recovery customer',0,0,10000,0)",[fixtureCustomer]);
  await seed.query('COMMIT');
 }finally{await seed.end();}
 const readFixture=async()=>{
  const reader=createClient();
  try{
   await reader.connect();
   const product=await reader.query('SELECT id,name,sku,quantity::text AS quantity FROM products WHERE id=$1',[fixtureProduct]);
   const customer=await reader.query('SELECT id,name,credit_balance::text AS credit FROM customers WHERE id=$1',[fixtureCustomer]);
   assert.equal(product.rows.length,1);assert.equal(customer.rows.length,1);
   assert.equal(Number(product.rows[0].quantity),8);assert.equal(Number(customer.rows[0].credit),0);
   return {product:product.rows[0],customer:customer.rows[0]};
  }finally{await reader.end();}
 };
 const seeded=await readFixture();
 const thirdFile=await start({local:newLocal,runtime:newRuntime,control:newControl,loc:newLoc,record:newRecord});
 const idle=inspectDesktopRestartCheckpoint(newLoc,project,version);
 assert.equal(idle.phase,'idle');
 const idleBytes=fs.readFileSync(thirdFile);
 const initialInstance=readDesktopEvidence(newRecord);
 const killedPid=child.pid;
 let originalWriter,originalGuardian;
 const killer=admin();
 try{
  await killer.connect();
  // Wait for both real dedicated sessions and the retirement of ordinary
  // pool clients. The production policy remains disabled throughout.
  let writer,guardian;
  await until(async()=>{
   const locks=await killer.query("SELECT l.pid,l.objid::int AS id,l.mode,a.backend_start::text AS started FROM pg_locks l JOIN pg_database d ON d.oid=l.database JOIN pg_stat_activity a ON a.pid=l.pid WHERE d.datname='hardware_pos_ars' AND l.locktype='advisory' AND l.classid=1642958133::oid AND l.objid IN (1,2) AND l.objsubid=2 AND l.granted");
   writer=locks.rows.find(row=>row.id===1&&row.mode==='ExclusiveLock');
   guardian=locks.rows.find(row=>row.id===2&&row.mode==='ShareLock');
   const clients=await killer.query("SELECT pid FROM pg_stat_activity WHERE datname='hardware_pos_ars' AND backend_type='client backend'");
   return !!writer&&!!guardian&&writer.pid!==guardian.pid&&locks.rows.length===2&&clients.rows.length===2&&clients.rows.every(row=>[writer.pid,guardian.pid].includes(row.pid));
  },'Registered production writer and independent guardian were not both available: '+logs);
  originalWriter=writer;
  originalGuardian=guardian;
  assert.equal((await killer.query('SELECT pg_terminate_backend($1::integer) AS terminated',[writer.pid])).rows[0].terminated,true);
 }finally{await killer.end();}
 const incidentFile=path.join(newRuntime,'.ars-writer-loss.json');
 let observed;
 await until(async()=>{
  observed=await inspectWriterLoss(newRuntime);
  return observed.state==='reconciliation-required'&&readWriterLossObservation(newRuntime).activity==='idle-observed';
 },'Real writer loss did not retain idle incident evidence: '+logs);
 assert.equal(observed.pid,killedPid);
 const incidentBytes=fs.readFileSync(incidentFile);
 const observationFile=path.join(newRuntime,'writer-loss-observation-'+observed.incidentDigest+'.json');
 const observation=JSON.parse(fs.readFileSync(observationFile,'utf8'));
 assert.deepEqual(Buffer.from(observation.checkpointSnapshot,'base64'),idleBytes);
 assert.equal(JSON.parse(fs.readFileSync(thirdFile,'utf8')).phase,'busy');
 assert.throws(()=>inspectDesktopRestartCheckpoint(newLoc,project,version),/recovery evidence/);
 const ready=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(5000)});
 assert.equal(ready.status,503);assert.equal((await ready.json()).database,'recovery-required');
 const refused=await fetch('http://127.0.0.1:3000/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
 assert.equal(refused.status,503);await refused.arrayBuffer();
 assert.deepEqual(fs.readFileSync(incidentFile),incidentBytes);
 // The running, unmodified production server must now complete its
 // protected observation, but must NOT publish a new operational writer.
 await until(async()=>{
  const response=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,503);
  const body=await response.json();
  assert.equal(body.database,'recovery-required');
  return body.independentContinuityObservedAtIdleLoss===true&&body.protectedCandidateObservedAtIdleLoss===true;
 },'Protected candidate observation did not complete in the compiled server: '+logs);
 const receipts=fs.readdirSync(newRuntime).filter(n=>n.startsWith('continuity-handoff-'+observed.incidentDigest+'-')&&n.endsWith('.json'));
 assert.equal(receipts.length,1);
 const handoff=parseDesktopEvidence(readDesktopEvidence(path.join(newRuntime,receipts[0])));
 assert.equal(handoff.incidentDigest,observed.incidentDigest);
 assert.equal(handoff.kind,'continuity-writer-handoff-observation');
 assert.equal(handoff.guardianPid,originalGuardian.pid);
 assert.equal(handoff.guardianStarted,originalGuardian.started);
 assert.notEqual(handoff.backendPid,originalWriter.pid);
 assert.equal(handoff.writerRetained,true);
 assert.equal(handoff.transactionFenceReleased,true);
 assert.equal(handoff.queryCount,18);
 for(const flag of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','automaticReplayAllowed'])assert.equal(handoff[flag],false);
 assert.equal(handoff.liveIdleEvidence.idleCheckpointDigest,sha(idleBytes));
 assert.equal(handoff.liveIdleEvidence.checkpointDigest,readDesktopEvidence(thirdFile).digest);
 assert.equal(handoff.liveIdleEvidence.instanceDigest,initialInstance.digest);
 assert.deepEqual(fs.readFileSync(incidentFile),incidentBytes);
 assert.equal(fs.existsSync(path.join(newRuntime,'.ars-writer-recovery-pending.json')),false);
 const checkGuardian=admin();
 try{
  await checkGuardian.connect();
  const remaining=await checkGuardian.query("SELECT l.pid,l.objid::int AS id,l.mode FROM pg_locks l JOIN pg_database d ON d.oid=l.database WHERE d.datname='hardware_pos_ars' AND l.locktype='advisory' AND l.classid=1642958133::oid AND l.objid IN (1,2,3) AND l.objsubid=2 AND l.granted");
  assert.deepEqual(remaining.rows,[{pid:originalGuardian.pid,id:2,mode:'ShareLock'}]);
 }finally{await checkGuardian.end();}
 console.log('Compiled Windows server retained independent protection, reconstructed a candidate, and refused operational publication as required.');
 // Authenticated incident drain, not a normal shutdown or force termination.
 const reply=await new Promise((resolve,reject)=>{
  const socket=net.createConnection('\\\\.\\pipe\\'+activePipe);
  let result='';
  socket.setTimeout(5000,()=>socket.destroy(Error('Incident pipe timed out.')));
  socket.on('error',reject);
  socket.on('connect',()=>socket.write(activeSecret+':INCIDENT_DRAIN\n'));
  socket.on('data',b=>{result+=b.toString('utf8');if(result.length>128)socket.destroy(Error('Invalid incident reply.'));});
  socket.on('end',()=>resolve(result));
 });
 assert.equal(reply,'INCIDENT_DRAIN_REQUESTED\n');
 await until(()=>child.exitCode!==null||child.signalCode!==null,'Incident drain did not exit.');
 assert.equal(child.exitCode,23);
 await stopSynthetic();
 const drainFile=path.join(newRuntime,'.ars-writer-drain.json');
 const drainBytes=fs.readFileSync(drainFile);
 const drain=JSON.parse(drainBytes.toString('utf8'));
 assert.equal(drain.incidentDigest,observed.incidentDigest);assert.equal(drain.ordinaryShutdownVerified,false);
 const snapshot=()=>{
  const marker=readDesktopEvidence(incidentFile,8192);
  const inst=readDesktopEvidence(newRecord,8192);
  const invalidated=readDesktopEvidence(thirdFile);
  return {incident:{...parseDesktopEvidence(marker),digest:marker.digest},
   observation:parseDesktopEvidence(readDesktopEvidence(observationFile,98304)),
   checkpoint:JSON.parse(idleBytes.toString('utf8')),binding:idle.binding,
   drain:parseDesktopEvidence(readDesktopEvidence(drainFile)),
   instance:parseDesktopEvidence(inst),instanceDigest:inst.digest,
   invalidatedCheckpoint:parseDesktopEvidence(invalidated),invalidatedCheckpointDigest:invalidated.digest};
 };
 const reviewClient=createClient();
 const loaderPath=path.join(project,'dist','recovery-advanced-controls.mjs');
 const loaderDigest=readDesktopEvidence(loaderPath,256*1024*1024).digest;
 const assertLoader=()=>assert.equal(readDesktopEvidence(loaderPath,256*1024*1024).digest,loaderDigest);
 const loader=await import(pathToFileURL(loaderPath).href);
 const assertNative=async()=>child===null&&readDesktopEvidence(newRecord).digest===initialInstance.digest;
 const retainObservation=({baseline,hydration},scope)=>retainProtectedIdleObservation({runtime:newRuntime,incidentDigest:observed.incidentDigest,baseline,hydration,loaderDigest,scope,assertNative,assertLoader});
 const result=await reviewDrainedIdleIncident({
  snapshot,assertNative,retainObservation,
  verifyDatabase:binding=>verifyDesktopSessionDatabase(reviewClient,binding),
  withProtection:work=>withMaintenanceSession(reviewClient,'hardware_pos_ars',session=>withMaintenanceTableFence(reviewClient,session,fence=>withExclusiveDesktopReview(reviewClient,fence,work))),
  captureBaseline:async(first,scope)=>{
   await scope.assertActive();const tables=await fingerprintPublicTables(reviewClient);
   await scope.assertActive();const catalog=await fingerprintRecoveryCatalog(reviewClient,{schema:2});
   await scope.assertActive();const uploads=await fingerprintRecoveryUploads(path.join(newRuntime,'uploads'),scope);
   await scope.assertActive();return makeIdleIncidentBaseline({incidentDigest:first.incident.digest,evidence:first,tables,catalog,uploads});
  },
  rehearseHydration:scope=>loader.rehearseReconstructedState(reviewClient,()=>scope.assertActive())
 });
 assert.equal(result.hydration.baselineMatched,true);
 assert.equal(result.hydration.queryCount,18);
 assert.equal(result.retainedObservation.baselineRetained,true);
 assert.equal(assertRetainedIdleObservation({runtime:newRuntime,incidentDigest:observed.incidentDigest,retainedObservation:result.retainedObservation}),true);
 assert.deepEqual(await readFixture(),seeded,'Pre-incident synthetic stock and customer records must survive protected recovery review.');
 for(const flag of ['startupAllowed','recoveryAllowed','operationalReady','accountingVerified'])assert.equal(result[flag],false);
 assert.deepEqual(fs.readFileSync(incidentFile),incidentBytes);
 assert.deepEqual(fs.readFileSync(drainFile),drainBytes);
 assert.equal(readDesktopEvidence(newRecord).digest,initialInstance.digest);
 assert.throws(()=>inspectDesktopRestartCheckpoint(newLoc,project,version),/recovery evidence/);
 // The real compiled backend must refuse an ordinary restart even after
 // successful read-only review. Do not replace the retained instance record.
 const rejectedPipe='ars-pos-'+randomUUID().replaceAll('-','');
 const rejectedSecret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 child=spawn(process.execPath,[path.join(project,'dist','server.cjs')],{cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe'],env:fixtureEnvironment(newLocal,newRuntime,rejectedPipe,rejectedSecret)});
 let rejectedLogs='';
 exited=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{rejectedLogs=(rejectedLogs+b).slice(-16000);});
 await until(()=>child.exitCode!==null||child.signalCode!==null,'Unapproved restart did not exit.');
 assert.equal(child.exitCode,1);
 // Wait for stdout/stderr to finish draining before matching the reason.
 await Promise.all([child.stdout,child.stderr].map(stream=>stream.readableEnded?Promise.resolve():new Promise(resolve=>stream.once('end',resolve))));
 assert.match(rejectedLogs,/Unresolved maintenance evidence\. Startup blocked\./);
 await stopSynthetic();
 assert.equal(fs.existsSync(path.join(newControl,checkpointName(rejectedPipe))),false);
 assert.deepEqual(fs.readFileSync(incidentFile),incidentBytes);
 assert.deepEqual(fs.readFileSync(drainFile),drainBytes);
 assert.equal(readDesktopEvidence(newRecord).digest,initialInstance.digest);
 assert.equal(assertRetainedIdleObservation({runtime:newRuntime,incidentDigest:observed.incidentDigest,retainedObservation:result.retainedObservation}),true);
 assert.deepEqual(await readFixture(),seeded);
 console.log('Real Windows writer-session termination: readiness and mutations blocked, authenticated drain completed, protected reconstruction matched, and incident retained. Native installed-host authorization was not exercised.');
 // Distinct disposable state, same seeded fixture database. Terminate both
 // owned backend connections, without changing or clearing the earlier incident.
 const outageLocal=path.join(root,'desktop-full-outage-local');
 const outageState=path.join(outageLocal,'RS Nextward','ARS Distributor'),outageControl=path.join(outageState,'desktop-control'),outageRuntime=path.join(outageState,'runtime'),outageRecord=path.join(outageControl,'instance.json');
 const outageLoc={platform:'win32',state:outageState,control:outageControl,runtime:outageRuntime};
 for(const p of [outageControl,path.join(outageRuntime,'uploads'),path.join(outageRuntime,'backups')])fs.mkdirSync(p,{recursive:true});
 fs.copyFileSync(path.join(control,'database-binding.json'),path.join(outageControl,'database-binding.json'),fs.constants.COPYFILE_EXCL);
 fs.copyFileSync(path.join(state,'installation-identity.json'),path.join(outageState,'installation-identity.json'),fs.constants.COPYFILE_EXCL);
 write(path.join(outageState,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime:outageRuntime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
 fs.copyFileSync(path.join(runtime,'.env.local'),path.join(outageRuntime,'.env.local'),fs.constants.COPYFILE_EXCL);
 const outageFile=await start({local:outageLocal,runtime:outageRuntime,control:outageControl,loc:outageLoc,record:outageRecord});
 const outageAdmin=admin();
 try{
  await outageAdmin.connect();
  let pair=[];
  await until(async()=>{
   const locks=await outageAdmin.query("SELECT l.pid,l.objid::int AS id,l.mode FROM pg_locks l JOIN pg_database d ON d.oid=l.database WHERE d.datname='hardware_pos_ars' AND l.locktype='advisory' AND l.classid=1642958133::oid AND l.objid IN (1,2) AND l.objsubid=2 AND l.granted");
   pair=locks.rows;
   return pair.length===2&&pair.some(r=>r.id===1&&r.mode==='ExclusiveLock')&&pair.some(r=>r.id===2&&r.mode==='ShareLock');
  },'Outage fixture did not establish both protection sessions.');
  // Lose the independent witness first, then the writer, in one bounded SQL
  // call so no new guardian can become established between commands.
  const guardian=pair.find(r=>r.id===2),writer=pair.find(r=>r.id===1);
  const terminated=await outageAdmin.query("SELECT pg_terminate_backend($1::integer) AS guardian,pg_terminate_backend($2::integer) AS writer",[guardian.pid,writer.pid]);
  assert.deepEqual(terminated.rows,[{guardian:true,writer:true}]);
 }finally{await outageAdmin.end();}
 await until(async()=>{
  const r=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(5000)});
  const body=await r.json();
  return r.status===503&&body.database==='recovery-required'&&body.returnedDatabaseObservedAfterIdleOutage===true;
 },'Protected full-outage observation did not complete: '+logs);
 const outageIncident=await inspectWriterLoss(outageRuntime);
 assert.equal(outageIncident.state,'reconciliation-required');
 const evidenceNames=fs.readdirSync(outageRuntime).filter(n=>n.startsWith('full-outage-observation-'+outageIncident.incidentDigest+'-'));
 assert.equal(evidenceNames.length,1);
 const outageReceipt=parseDesktopEvidence(readDesktopEvidence(path.join(outageRuntime,evidenceNames[0])));
 assert.equal(outageReceipt.reconstructionMatched,true);assert.equal(outageReceipt.continuousWitnessVerified,false);assert.equal(outageReceipt.preOutageBaselineMatched,false);
 for(const flag of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','automaticReplayAllowed'])assert.equal(outageReceipt[flag],false);
 assert.equal(JSON.parse(fs.readFileSync(outageFile,'utf8')).phase,'busy');
 assert.deepEqual(await readFixture(),seeded);
 await stopSynthetic();
 console.log('Both real PostgreSQL protection sessions lost: returned database reviewed under exclusive locks, no business state published, incident retained.');

 // Regression for an abandoned, genuinely read-only request followed by
 // ordinary shutdown. Preserve all previous negative interruption tests.
 // Run only against the disposable CI database and a distinct runtime.
 const cancelLocal=path.join(root,'desktop-read-cancel-local');
 const cancelState=path.join(cancelLocal,'RS Nextward','ARS Distributor');
 const cancelControl=path.join(cancelState,'desktop-control'),cancelRuntime=path.join(cancelState,'runtime');
 const cancelRecord=path.join(cancelControl,'instance.json');
 const cancelLoc={platform:'win32',state:cancelState,control:cancelControl,runtime:cancelRuntime};
 for(const p of [cancelControl,path.join(cancelRuntime,'uploads'),path.join(cancelRuntime,'backups')])fs.mkdirSync(p,{recursive:true});
 fs.copyFileSync(path.join(control,'database-binding.json'),path.join(cancelControl,'database-binding.json'),fs.constants.COPYFILE_EXCL);
 fs.copyFileSync(path.join(state,'installation-identity.json'),path.join(cancelState,'installation-identity.json'),fs.constants.COPYFILE_EXCL);
 write(path.join(cancelState,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime:cancelRuntime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
 fs.copyFileSync(path.join(runtime,'.env.local'),path.join(cancelRuntime,'.env.local'),fs.constants.COPYFILE_EXCL);
 const cancelFile=await start({local:cancelLocal,runtime:cancelRuntime,control:cancelControl,loc:cancelLoc,record:cancelRecord});
 const readLocker=createClient();
 try{
  await readLocker.connect();
  await readLocker.query('BEGIN');
  await readLocker.query('LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE');
  pendingRequest=http.get({hostname:'127.0.0.1',port:3000,path:'/api/auth/setup-status'});
  pendingRequest.on('error',()=>{});
  pendingRequest.on('response',response=>response.resume());
  await until(async()=>{
   await readLocker.query('SELECT pg_stat_clear_snapshot()');
   const q=await readLocker.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%SELECT EXISTS(SELECT 1 FROM users)%') AS waiting");
   return q.rows[0]?.waiting===true;
  },'Read-only cancellation reproduction never reached the real database.');
  const closed=new Promise(resolve=>pendingRequest.once('close',resolve));
  pendingRequest.destroy();
  await closed;pendingRequest=null;
  // Keep the DB query blocked briefly so the server sees the disconnected
  // HTTP client before the read transaction is allowed to finish.
  await delay(750);
 }finally{
  try{await readLocker.query('ROLLBACK');}finally{await readLocker.end();}
 }
 const completed=await fetch('http://127.0.0.1:3000/api/auth/setup-status',{signal:AbortSignal.timeout(10000)});
 assert.equal(completed.status,200);assert.equal((await completed.json()).setupRequired,true);
 const ciAdmin={name:'Cancellation CI Administrator',email:'cancel-'+randomUUID()+'@example.invalid',password:randomUUID()};
 const createAdmin=await fetch('http://127.0.0.1:3000/api/auth/setup-admin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...ciAdmin,confirmPassword:ciAdmin.password}),signal:AbortSignal.timeout(15000)});
 assert.equal(createAdmin.status,201);await createAdmin.json();
 const login=await fetch('http://127.0.0.1:3000/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...ciAdmin,shopId:'shop-main'}),signal:AbortSignal.timeout(15000)});
 assert.equal(login.status,200);
 const token=(await login.json()).token;assert.equal(typeof token,'string');
 const auth={Authorization:'Bearer '+token};
 const pollLocker=createClient();
 try{
  await pollLocker.connect();
  await pollLocker.query('BEGIN');
  await pollLocker.query('LOCK TABLE public.auth_sessions IN ACCESS EXCLUSIVE MODE');
  pendingRequest=http.get({hostname:'127.0.0.1',port:3000,path:'/api/desktop-update/details',headers:auth});
  pendingRequest.on('error',()=>{});
  pendingRequest.on('response',response=>response.resume());
  await until(async()=>{
   await pollLocker.query('SELECT pg_stat_clear_snapshot()');
   const q=await pollLocker.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%SELECT id FROM auth_sessions WHERE%') AS waiting");
   return q.rows[0]?.waiting===true;
  },'Update details cancellation never reached authenticated database read.');
  assert.equal(parseDesktopEvidence(readDesktopEvidence(cancelFile)).phase,'busy','Actual DB work must retain busy checkpoint.');
  const closed=new Promise(resolve=>pendingRequest.once('close',resolve));
  pendingRequest.destroy();await closed;pendingRequest=null;
  await delay(750);
 }finally{
  try{await pollLocker.query('ROLLBACK');}finally{await pollLocker.end();}
 }
 const poll=await fetch('http://127.0.0.1:3000/api/desktop-update/details',{headers:auth,signal:AbortSignal.timeout(10000)});
 assert.equal(poll.status,200);assert.equal((await poll.json()).installedVersion,version);
 // Exercise the actual fenced invoice-draft hydration route as well as the
 // setup/update polling routes. A lost read response is not a lost sale.
 const draftHeaders={...auth,'X-Shop-Id':'shop-main'};
 const draftUrl='http://127.0.0.1:3000/api/invoice-draft';
 const beforeDraft=await fetch(draftUrl,{headers:draftHeaders,signal:AbortSignal.timeout(10000)});
 assert.equal(beforeDraft.status,200);
 const draftBaseline=await beforeDraft.json();
 const draftLocker=createClient();
 try{
  await draftLocker.connect();
  await draftLocker.query('BEGIN');
  await draftLocker.query('LOCK TABLE public.ars_editable_invoice_drafts IN ACCESS EXCLUSIVE MODE');
  pendingRequest=http.get(draftUrl,{headers:draftHeaders});
  pendingRequest.on('error',()=>{});
  pendingRequest.on('response',response=>response.resume());
  await until(async()=>{
   await draftLocker.query('SELECT pg_stat_clear_snapshot()');
   const q=await draftLocker.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%SELECT revision,payload,updated_at,checkout_revision FROM ars_editable_invoice_drafts WHERE owner_id=%') AS waiting");
   return q.rows[0]?.waiting===true;
  },'Invoice draft cancellation never reached the fenced database read.');
  assert.equal(parseDesktopEvidence(readDesktopEvidence(cancelFile)).phase,'busy','Draft hydration must retain busy evidence during its database transaction.');
  const closed=new Promise(resolve=>pendingRequest.once('close',resolve));
  pendingRequest.destroy();await closed;pendingRequest=null;
  await delay(750);
 }finally{
  try{await draftLocker.query('ROLLBACK');}finally{await draftLocker.end();}
 }
 const afterDraft=await fetch(draftUrl,{headers:draftHeaders,signal:AbortSignal.timeout(10000)});
 assert.equal(afterDraft.status,200);
 assert.deepEqual(await afterDraft.json(),draftBaseline,'Abandoned draft hydration must not change the saved draft.');
 console.log('Fenced invoice draft read cancellation exercised; draft response unchanged.');
 // Reproduce the v1.0.29 customer save -> failed refresh -> close incident.
 // A real PostgreSQL query is cancelled while blocked in a read-only lookup;
 // the resulting HTTP 503 must remain visible, but must not latch a fault.
 const newCustomerName='CI shutdown customer '+randomUUID();
 const customerResponse=await fetch('http://127.0.0.1:3000/api/customers',{method:'POST',headers:{...draftHeaders,'Content-Type':'application/json'},body:JSON.stringify({name:newCustomerName,phone:'',email:'',address:'',creditLimit:0}),signal:AbortSignal.timeout(30000)});
 assert.equal(customerResponse.status,200);
 const savedCustomer=await customerResponse.json();
 assert.equal(savedCustomer.name,newCustomerName);
 const historyUrl='http://127.0.0.1:3000/api/customer-return-history';
 // A healthy baseline must actually query PostgreSQL before fault injection.
 const baselineResponse=await fetch(historyUrl,{headers:draftHeaders,signal:AbortSignal.timeout(10000)});
 assert.equal(baselineResponse.status,200,'Return-history baseline must succeed before PostgreSQL cancellation.');
 const baselineHistory=await baselineResponse.json();
 assert.equal(baselineHistory.shopId,'shop-main');
 assert.ok(Array.isArray(baselineHistory.returns)&&Array.isArray(baselineHistory.refunds));
 const historyLocker=createClient();
 try{
  await historyLocker.connect();
  await historyLocker.query('BEGIN');
  await historyLocker.query('LOCK TABLE public.ars_gl_sales_returns IN ACCESS EXCLUSIVE MODE');
  const response=fetch(historyUrl,{headers:draftHeaders,signal:AbortSignal.timeout(20000)});
  // Avoid an unhandled rejection should a fixture assertion fail first.
  response.catch(()=>{});
  let blockedPid;
  await until(async()=>{
   await historyLocker.query('SELECT pg_stat_clear_snapshot()');
   // PostgreSQL truncates long query text. Identify the reader waiting
   // for this fixture's exclusive table lock, never an unrelated session.
   const q=await historyLocker.query(`SELECT a.pid FROM pg_stat_activity a
     JOIN pg_locks l ON l.pid=a.pid AND l.database=a.datid
     WHERE a.datname=current_database() AND a.usename=current_user
       AND a.state='active' AND a.wait_event_type='Lock'
       AND l.locktype='relation' AND l.relation='public.ars_gl_sales_returns'::regclass
       AND l.mode='AccessShareLock' AND NOT l.granted
       AND pg_backend_pid()=ANY(pg_blocking_pids(a.pid))`);
   if(q.rows.length!==1)return false;
   blockedPid=q.rows[0].pid;return true;
  },'Customer return-history read did not reach PostgreSQL.');
  assert.equal(parseDesktopEvidence(readDesktopEvidence(cancelFile)).phase,'busy');
  assert.equal((await historyLocker.query('SELECT pg_cancel_backend($1) AS cancelled',[blockedPid])).rows[0].cancelled,true);
  const failed=await response;
  assert.equal(failed.status,503);
  assert.match((await failed.json()).error,/Customer return history requires reconciliation/);
 }finally{
  try{await historyLocker.query('ROLLBACK');}finally{await historyLocker.end();}
 }
 const historyAfter=await fetch(historyUrl,{headers:draftHeaders,signal:AbortSignal.timeout(10000)});
 assert.equal(historyAfter.status,200);
 assert.deepEqual(await historyAfter.json(),baselineHistory,'Cancelled lookup must not change return or refund history.');
 // Repeat the same underlying driver failure on read requests across the
 // application. Cancelling an authenticated lookup before dispatch is not
 // evidence of an interrupted business write. Never retry mutations here.
 const refusedCustomerName='CI unauthenticated customer '+randomUUID();
 for(const route of ['/api/customers/'+encodeURIComponent(savedCustomer.id)+'/email-preferences','/api/receivable-aging','/api/financial-accounts','/api/inventory-valuation','/api/ledger/accounts','/api/ars/payroll/policies','/api/backup/storage-health','/api/admin/business-email','/api/customers']){
  const locker=createClient();
  try{
   await locker.connect();await locker.query('BEGIN');
   await locker.query('LOCK TABLE public.auth_sessions IN ACCESS EXCLUSIVE MODE');
   const response=fetch('http://127.0.0.1:3000'+route,{headers:route==='/api/customers'?{...draftHeaders,'Content-Type':'application/json'}:draftHeaders,...(route==='/api/customers'?{method:'POST',body:JSON.stringify({name:refusedCustomerName})}:{}),signal:AbortSignal.timeout(20000)});
   response.catch(()=>{});
   let blockedPid;
   await until(async()=>{
    await locker.query('SELECT pg_stat_clear_snapshot()');
    const q=await locker.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%SELECT id FROM auth_sessions WHERE%'");
    if(q.rows.length!==1)return false;
    blockedPid=q.rows[0].pid;return true;
   },'Authenticated read did not reach PostgreSQL: '+route);
   assert.equal((await locker.query('SELECT pg_cancel_backend($1) AS cancelled',[blockedPid])).rows[0].cancelled,true);
   const failure=await response;
   assert.equal(failure.status,503,route);
   assert.match((await failure.json()).error,/Cannot verify account session/);
  }finally{
   try{await locker.query('ROLLBACK');}finally{await locker.end();}
  }
 }
 await until(()=>parseDesktopEvidence(readDesktopEvidence(cancelFile)).phase==='idle','Read failure incorrectly retained a busy checkpoint: '+logs);
 const verifyCustomer=createClient();
 try{
  await verifyCustomer.connect();
  const q=await verifyCustomer.query('SELECT id,name FROM customers WHERE id=$1 AND name=$2',[savedCustomer.id,newCustomerName]);
  assert.equal(q.rowCount,1,'Confirmed customer must remain saved exactly once.');
  assert.equal((await verifyCustomer.query('SELECT id FROM customers WHERE name=$1',[refusedCustomerName])).rowCount,0,'Refused authentication must not create a customer.');
 }finally{await verifyCustomer.end();}
 console.log('Customer creation, real customer-return-history 503 and cross-module read failures settled without clearing evidence.');

 assert.deepEqual(await readFixture(),seeded);
 const normalReply=await new Promise((resolve,reject)=>{
  const socket=net.createConnection('\\\\.\\pipe\\'+activePipe);
  let result='';
  socket.setTimeout(5000,()=>socket.destroy(Error('Ordinary shutdown pipe timed out.')));
  socket.on('error',reject);
  socket.on('connect',()=>socket.write(activeSecret+'\n'));
  socket.on('data',b=>{result+=b.toString('utf8');if(result.length>128)socket.destroy(Error('Invalid shutdown reply.'));});
  socket.on('end',()=>resolve(result));
 });
 assert.equal(normalReply,'SHUTDOWN_REQUESTED\n');
 await until(()=>child.exitCode!==null||child.signalCode!==null,'Cancelled-read shutdown did not exit.');
 const finalCheckpoint=parseDesktopEvidence(readDesktopEvidence(cancelFile));
 const diagnosticPath=path.join(cancelControl,'shutdown-diagnostic-'+activePipe.slice(8)+'.json');
 const diagnostic=fs.existsSync(diagnosticPath)?parseDesktopEvidence(readDesktopEvidence(diagnosticPath)):null;
 console.log('Cancelled read shutdown result:',JSON.stringify({exitCode:child.exitCode,phase:finalCheckpoint.phase,diagnostic}));
 // This must fail on the defective baseline if the hypothesized mechanism
 // is reproduced. Never relax this requirement to make the suite green.
 assert.equal(child.exitCode,0,'Read-only response cancellation prevented ordinary shutdown.');
 assert.equal(finalCheckpoint.phase,'drained');
 await stopSynthetic();
 assert.equal((await reviewDesktopRestartUnderProtection(createClient(),cancelLoc,project,version)).phase,'drained');
 assert.deepEqual(await readFixture(),seeded);
 console.log('Abandoned read-only request settled safely; authenticated shutdown and protected restart review passed.');


}finally{
 pendingRequest?.destroy();
 if(child)await stopSynthetic();
}
