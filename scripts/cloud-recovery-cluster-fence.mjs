// Cluster-level cutover fence. Tested only on the disposable PostgreSQL CI service.
// Holds a separate maintenance-database advisory lock while the two business
// databases reject connections. Never terminates sessions or drops a database.
import {recoveryDatabaseNames,classifyDatabaseCutover} from './cloud-recovery-database-switch.mjs';
import {captureWindowsCloudRecoveryProtection} from './windows-cloud-recovery-hold.mjs';
import {HANDOFF_CLASS} from './database-handoff-gate.mjs';
import {observeWindowsCloudCutoverAdmission} from './windows-cloud-cutover-admission.mjs';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {isDeepStrictEqual} from 'node:util';
import {join} from 'node:path';
import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {inspectCloudCutoverJournal} from './cloud-recovery-cutover-rehearsal.mjs';
import {assertPriorCloudProcessesExited} from './windows-cloud-process-lifecycle.mjs';
const lockClass=194972731,lockId=2;
const installedScopes=new WeakMap();
export async function assertInstalledCloudClusterScope(client,scope){
 if(!scope||installedScopes.get(scope)!==client||await scope.assertActive()!==true)throw Error('Installed cluster scope is not owned by this coordinator.');
 return true;
}
export async function withDisposableCloudClusterFence(client,{recoveryId,previousOid,candidateOid,systemIdentifier,assertMaintenanceHold,signal,work,handoffOriginal}={}){
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'||client?.connectionParameters?.database!=='postgres'||client.connectionParameters.host!=='127.0.0.1'||String(client.connectionParameters.port)!=='55439'||typeof systemIdentifier!=='string'||!/^[1-9][0-9]{0,19}$/.test(systemIdentifier)||!signal||typeof assertMaintenanceHold!=='function'||typeof work!=='function'||handoffOriginal!==undefined&&typeof handoffOriginal!=='function')throw Error('Disposable cluster cutover protection required.');
 return withBoundCloudClusterFence(client,{recoveryId,previousOid,candidateOid,systemIdentifier,assertMaintenanceHold,signal,work,handoffOriginal,profile:'disposable'});
}
// Native internal adapter. Never creates the hold or releases the launch block.
// Fresh transfer requires an existing original maintenance owner; interrupted
// transfer may resume only if both exact databases already reject connections.
export async function withInstalledCloudClusterFence(client,{state,recoveryId,signal,assertNativeStopped,assertNativeDatabase,work,handoffOriginal,assertNativeMutex}={}){
 if(process.platform!=='win32'||client?.connectionParameters?.database!=='postgres'||client.connectionParameters.host!=='127.0.0.1'||String(client.connectionParameters.port)!=='5433'||client.connectionParameters.user!=='ars'||!signal||typeof assertNativeStopped!=='function'||typeof assertNativeDatabase!=='function'||typeof work!=='function'||handoffOriginal!==undefined&&typeof handoffOriginal!=='function')throw Error('Protected installed Windows cluster coordinator required.');
 if(assertNativeMutex!==undefined&&typeof assertNativeMutex!=='function')throw Error('Invalid private readiness mutex observer.');
 let privateReadiness=false;
 const protection=await captureWindowsCloudRecoveryProtection({state,recoveryId,signal,assertNativeStopped:()=>privateReadiness?assertNativeMutex():assertNativeStopped()});
 const evidence=await protection.observe(),h=evidence.handoff;
 const assertMaintenanceHold=async()=>{
  await protection.assertActive();
  if(await assertNativeDatabase(evidence)!==true)throw Error('Registered Windows cluster identity unavailable.');
  await protection.assertActive();return true;
 };
 const transferPath=join(evidence.folder,'cloud-cluster-handoff.json');
 const expectedTransfer={schema:1,kind:'windows-cloud-cluster-handoff',recoveryId,holdDigest:protection.holdDigest,originalDatabaseOid:h.originalDatabaseOid,candidateDatabaseOid:h.candidateDatabaseOid,systemIdentifier:h.systemIdentifier,connectionsDisabled:true,originalPreserved:true,operationalRecoveryAuthorized:false,startupAllowed:false};
 const verifyTransfer=()=>{
  const actual=JSON.parse(readBoundFile(transferPath,8192).toString('utf8'));
  if(!isDeepStrictEqual(actual,expectedTransfer))throw Error('Durable original maintenance transfer differs.');
 };
 const transfer=handoffOriginal?async disable=>handoffOriginal(async(originalClient,scope)=>{
  await assertMaintenanceHold();
  if(evidence.registrationSelection!=='previous')throw Error('Fresh original transfer requires original registration.');
  const admission=await observeWindowsCloudCutoverAdmission(originalClient,scope,{destination:evidence.folder,backupRoot:join(state,'runtime','backups'),uploadsRoot:join(state,'runtime','uploads'),maintenanceDigest:h.maintenanceDigest,configDigest:h.configDigest});
  if(!isDeepStrictEqual(admission,evidence.admission))throw Error('Fresh cutover admission differs from retained evidence.');
  await assertMaintenanceHold();
  await disable(scope);
  await scope.assertActive();
  const file=await open(transferPath,'wx',0o600);
  try{await file.writeFile(JSON.stringify(expectedTransfer)+'\n');await file.sync();}finally{await file.close();}
  verifyTransfer();await scope.assertActive();
 }):undefined;
 if(!transfer)verifyTransfer();
 const readinessHooks=assertNativeMutex?{
  async before(direction){
   if(privateReadiness||await assertNativeStopped()!==true||await assertNativeMutex()!==true)throw Error('Protected readiness requires native stopped proof.');
   const current=await protection.observe(),journal=await inspectCloudCutoverJournal(current.folder,current.holdDigest);
   if(current.registrationSelection!==direction||journal.phase!==direction+'-verified')throw Error('Readiness selection differs from terminal journal.');
   await assertPriorCloudProcessesExited({folder:current.folder,recoveryId,assertProtected:assertNativeStopped});
   const intent={schema:1,kind:'windows-cloud-readiness-admission',recoveryId,direction,holdDigest:current.holdDigest,terminalDigest:journal.previous,databaseOid:direction==='candidate'?h.candidateDatabaseOid:h.originalDatabaseOid,systemIdentifier:h.systemIdentifier,startupAllowed:false,operationalRecoveryAuthorized:false};
   const raw=Buffer.from(JSON.stringify(intent)+'\n'),filePath=join(current.folder,'cloud-admission-'+journal.previous+'.json');
   const file=await open(filePath,'wx',0o600);
   try{await file.writeFile(raw);await file.sync();}finally{await file.close();}
   if(!readBoundFile(filePath,8192).equals(raw)||await assertNativeStopped()!==true||await assertNativeMutex()!==true)throw Error('Readiness intent publication unconfirmed.');
   privateReadiness=true;
   return {intent,raw,filePath,folder:current.folder};
  },
  async after(record){
   if(!privateReadiness||await assertNativeMutex()!==true||await assertNativeStopped()!==true||!readBoundFile(record.filePath,8192).equals(record.raw))throw Error('Readiness admission closure unconfirmed.');
   await assertPriorCloudProcessesExited({folder:record.folder,recoveryId,assertProtected:assertNativeStopped});
   const current=await protection.observe(),journal=await inspectCloudCutoverJournal(current.folder,current.holdDigest);
   if(journal.previous!==record.intent.terminalDigest||current.registrationSelection!==record.intent.direction)throw Error('Readiness journal changed.');
   const closed={...record.intent,kind:'windows-cloud-readiness-admission-closed',intentDigest:createHash('sha256').update(record.raw).digest('hex'),connectionsDisabled:true,processesExited:true};
   const file=await open(join(record.folder,'cloud-admission-closed-'+journal.previous+'.json'),'wx',0o600);
   try{await file.writeFile(JSON.stringify(closed)+'\n');await file.sync();}finally{await file.close();}
   privateReadiness=false;await protection.assertActive();
  }
 }:undefined;
 return withBoundCloudClusterFence(client,{recoveryId,previousOid:h.originalDatabaseOid,candidateOid:h.candidateDatabaseOid,systemIdentifier:h.systemIdentifier,assertMaintenanceHold,signal,handoffOriginal:transfer,profile:'installed-windows',holdDigest:protection.holdDigest,readinessHooks,work:async scope=>{verifyTransfer();await scope.assertActive();const result=await work(scope);verifyTransfer();return result;}});
}
async function withBoundCloudClusterFence(client,{recoveryId,previousOid,candidateOid,systemIdentifier,assertMaintenanceHold,signal,work,handoffOriginal,profile,holdDigest,readinessHooks}){
 const names=recoveryDatabaseNames(recoveryId,profile),all=Object.values(names);
 const controller=new AbortController(),combined=AbortSignal.any([signal,controller.signal]);
 let held=false,owner;
 const lost=()=>controller.abort();
 client.on('error',lost);client.on('end',lost);
 const observe=async()=>{
  const q=await client.query("SELECT pg_backend_pid() AS pid,backend_start::text AS started,current_database() AS database,system_identifier::text AS identity FROM pg_stat_activity,pg_control_system() WHERE pid=pg_backend_pid()");
  if(q.rows?.length!==1||q.rows[0].database!=='postgres'||q.rows[0].identity!==systemIdentifier||!Number.isSafeInteger(q.rows[0].pid)||typeof q.rows[0].started!=='string')throw Error('Cluster fence identity mismatch.');
  return q.rows[0];
 };
 const check=async()=>{
  combined.throwIfAborted();
  if(await assertMaintenanceHold()!==true||!held)throw Error('Cluster maintenance hold unavailable.');
  const q=await client.query("SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.pid=pg_backend_pid() AND l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=$1::oid AND l.objid=$2::oid AND l.objsubid=2 AND l.mode='ExclusiveLock' AND l.granted AND a.pid=$3 AND a.backend_start=$4::timestamptz) AS held",[lockClass,lockId,owner.pid,owner.started]);
  if(q.rows?.length!==1||q.rows[0].held!==true)throw Error('Cluster fence lost.');
  const actual=await observe();
  if(actual.pid!==owner.pid||actual.started!==owner.started)throw Error('Cluster fence session changed.');
  combined.throwIfAborted();return true;
 };
 const inventory=async(allowBetween=false)=>{
  const rows=(await client.query('SELECT datname AS name,oid::text AS oid,datallowconn AS "allowConnections" FROM pg_database WHERE datname=ANY($1::text[]) ORDER BY datname',[all])).rows;
  const selection=classifyDatabaseCutover(rows,{recoveryId,previousOid,candidateOid,allowBetween,profile});
  return {rows,selection};
 };
 const noSessions=async()=>{
  const q=await client.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[])) OR EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=ANY($1::text[])) AS busy",[all]);
  if(q.rows?.length!==1||q.rows[0].busy!==false)throw Error('Existing database sessions block cutover; no sessions terminated.');
 };
 const assertFenced=async(allowBetween=false)=>{
  await check();
  const result=await inventory(allowBetween);
  if(allowBetween===true&&result.selection!=='between')throw Error('Intermediate rename boundary not observed.');
  if(result.rows.some(r=>r.allowConnections!==false))throw Error('Database connection fence not established.');
  await noSessions();await check();return true;
 };
 try{
  combined.throwIfAborted();
  if(await assertMaintenanceHold()!==true)throw Error('Cluster maintenance hold unavailable.');
  owner=await observe();
  const lock=await client.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[lockClass,lockId]);
  if(lock.rows?.length!==1||lock.rows[0].acquired!==true)throw Error('Another cluster recovery coordinator is active.');
  held=true;await check();
  if(handoffOriginal){
   let disabled=false;
   // Hold the cluster coordinator lock BEFORE the original maintenance
   // session is acquired. Disable new connections while that session still
   // owns all three advisory locks and its public table fence.
   await handoffOriginal(async scope=>{
    if(disabled||typeof scope?.assertActive!=='function'||!scope.signal||scope.owner?.database!==names.active||scope.owner.databaseOid!==previousOid||!Number.isSafeInteger(scope.owner.pid)||scope.owner.pid<1||typeof scope.owner.started!=='string')throw Error('Exact original maintenance owner required.');
    const verifyOwner=async(expectedAllowed)=>{
     combined.throwIfAborted();scope.signal.throwIfAborted();
     await scope.assertActive();await check();
     const {rows,selection}=await inventory();
     if(selection!=='previous'||rows.find(r=>r.name===names.active)?.allowConnections!==expectedAllowed||rows.find(r=>r.name===names.candidate)?.allowConnections!==false)throw Error('Original handoff inventory differs.');
     const q=await client.query("SELECT (SELECT count(*)::int FROM pg_stat_activity WHERE datname=$1 AND pid=$3 AND backend_start=$4::timestamptz AND backend_type='client backend') AS own,(SELECT count(*)::int FROM pg_stat_activity WHERE datname=ANY($2::text[]) AND pid<>$3) AS others,(SELECT count(*)::int FROM pg_prepared_xacts WHERE database=ANY($2::text[])) AS prepared,(SELECT count(DISTINCT objid)::int FROM pg_locks WHERE database=$5::oid AND pid=$3 AND locktype='advisory' AND classid=$6::oid AND objid IN (1,2,3) AND objsubid=2 AND mode='ExclusiveLock' AND granted) AS locks",[names.active,all,scope.owner.pid,scope.owner.started,previousOid,HANDOFF_CLASS]);
     const v=q.rows?.[0];
     if(q.rows?.length!==1||v?.own!==1||v.others!==0||v.prepared!==0||v.locks!==3)throw Error('Original maintenance session is not exclusive.');
     await scope.assertActive();await check();scope.signal.throwIfAborted();
    };
    await verifyOwner(true);
    // Autocommit makes the connection fence durable before releasing the
    // existing original session. Never reopen on an uncertain result.
    await client.query('ALTER DATABASE "'+names.active+'" ALLOW_CONNECTIONS false');
    await verifyOwner(false);
    disabled=true;
   });
   if(!disabled)throw Error('Original maintenance handoff was not completed.');
   await assertFenced();
  }
  await client.query('BEGIN');
  let committed=false;
  try{
   await client.query("SET LOCAL lock_timeout='5s'");
   await client.query("SET LOCAL statement_timeout='15s'");
   const before=await inventory();
   if(profile==='installed-windows'&&before.rows.some(r=>r.allowConnections!==false))throw Error('Installed cutover requires completed original maintenance transfer.');
   // Refuse existing sessions. Disabling access is not permission to kill them.
   await noSessions();await check();
   for(const row of before.rows)if(row.allowConnections)await client.query('ALTER DATABASE "'+row.name+'" ALLOW_CONNECTIONS false');
   await assertFenced();await client.query('COMMIT');committed=true;
  }finally{if(!committed)await client.query('ROLLBACK');}
  await assertFenced();
  // A connection that raced the transaction commit causes a blocked state.
  // Leave connections disabled and retain evidence rather than reopen blindly.
  // Rehearse a bounded readiness window under the SAME cluster lock.
  // Only the selected business database may admit sessions; the retained
  // database remains inaccessible. Installed admission additionally requires
  // durable intent, native mutex and independently verified child exit.
  let readinessWindow=false;
  const withReadinessAdmission=async({direction,verifyStopped,work:readiness}={})=>{
   if((profile!=='disposable'&&!readinessHooks)||readinessWindow||!['candidate','previous'].includes(direction)||typeof verifyStopped!=='function'||typeof readiness!=='function')throw Error('Disposable readiness admission required.');
   await assertFenced();
   if((await inventory()).selection!==direction||await verifyStopped()!==true)throw Error('Selected readiness database or stopped proof differs.');
   const retainedAdmission=readinessHooks?await readinessHooks.before(direction):null;
   readinessWindow=true;
   const assertWindow=async()=>{
    await check();
    const current=await inventory();
    if(current.selection!==direction||current.rows.find(r=>r.name===names.active)?.allowConnections!==true||current.rows.some(r=>r.name!==names.active&&r.allowConnections!==false))throw Error('Readiness connection admission differs.');
    const q=await client.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[]) AND datname<>$2) OR EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=ANY($1::text[])) AS busy",[all,names.active]);
    if(q.rows?.length!==1||q.rows[0].busy!==false)throw Error('Retained database or prepared transaction blocks readiness.');
    await check();return true;
   };
   let value,failed=false,failure;
   try{
    await check();await noSessions();
    await client.query('ALTER DATABASE "'+names.active+'" ALLOW_CONNECTIONS true');
    await assertWindow();
    try{value=await readiness(Object.freeze({signal:combined,assertActive:assertWindow,database:names.active,databaseOid:direction==='candidate'?candidateOid:previousOid,systemIdentifier,businessTrafficAllowed:false,startupAllowed:false}));}
    catch(error){failed=true;failure=error;}
   }finally{
    // On a surviving child/session, close admission but never terminate it.
    // If protection itself was lost, leave the durable outer hold intact.
    await check();
    const current=await inventory();
    if(current.selection!==direction||current.rows.some(r=>r.name!==names.active&&r.allowConnections!==false))throw Error('Readiness selection changed; retained protection required.');
    if(current.rows.find(r=>r.name===names.active)?.allowConnections===true)await client.query('ALTER DATABASE "'+names.active+'" ALLOW_CONNECTIONS false');
    await assertFenced();
    if(await verifyStopped()!==true)throw Error('Readiness child shutdown unconfirmed.');
    if(readinessHooks)await readinessHooks.after(retainedAdmission);
    readinessWindow=false;
   }
   if(failed)throw failure;
   return Object.freeze({value,selection:direction,connectionsDisabled:true,startupAllowed:false,operationalRecoveryAuthorized:false});
  };
  const scope=Object.freeze({signal:combined,assertActive:()=>assertFenced(),assertRenameBoundary:()=>assertFenced(true),owner:Object.freeze({...owner}),profile,recoveryId,previousOid,candidateOid,systemIdentifier,holdDigest,operationalRecoveryAuthorized:false,startupAllowed:false,withReadinessAdmission});
  if(profile==='installed-windows')installedScopes.set(scope,client);
  try{const result=await work(scope);await assertFenced();return result;}
  finally{installedScopes.delete(scope);}
 }finally{
  controller.abort();
  try{if(held){const q=await client.query('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[lockClass,lockId]);if(q.rows?.length!==1||q.rows[0].released!==true)throw Error('Cluster fence release unconfirmed.');}}
  finally{client.off('error',lost);client.off('end',lost);}
 }
}
