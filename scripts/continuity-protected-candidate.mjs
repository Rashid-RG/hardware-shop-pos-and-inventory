// Verify a fresh writer while an independent shared gate survives.
// Ordinary observation always closes the candidate. Ownership transfer is
// separately policy-locked or restricted to disposable hosted acceptance.
import {HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from './database-handoff-gate.mjs';
import {isDeepStrictEqual} from 'node:util';
import {writerLossClosureEnabled,interruptedOperationalReleaseEnabled,liveIdleOperationalPublicationEnabled} from './writer-loss-closure-policy.mjs';
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const ownerOk=o=>Number.isSafeInteger(o?.pid)&&o.pid>0&&typeof o.started==='string'&&o.started.length>0&&o.started.length<=128;
const tableSql="SELECT schemaname,tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename";
const ident=s=>'"'+s.replaceAll('"','""')+'"';
async function inspectCandidate({client,guardian,previous,expected,incidentDigest,assertContinuous,assertLocal,reconstruct,observeHandoff},acceptOwnership){
 if(!ownerOk(guardian)||!ownerOk(previous)||guardian.pid===previous.pid||expected?.database!=='hardware_pos_ars'||!/^\d{1,20}$/.test(expected.systemIdentifier??'')||!/^\d{1,10}$/.test(expected.databaseOid??'')||!hex(incidentDigest)||typeof client?.connect!=='function'||typeof client?.end!=='function'||typeof client?.release==='function'||typeof assertContinuous!=='function'||typeof assertLocal!=='function'||typeof reconstruct!=='function')throw Error('Bound continuity candidate required.');
 if(observeHandoff!==undefined&&typeof observeHandoff!=='function')throw Error('Invalid handoff observer.');
 const witness=Object.freeze({pid:guardian.pid,started:guardian.started});
 const original=Object.freeze({pid:previous.pid,started:previous.started});
 const database=Object.freeze({database:expected.database,systemIdentifier:expected.systemIdentifier,databaseOid:expected.databaseOid});
 let failed=false,begun=false,retained=false,owner;
 if(acceptOwnership!==undefined&&(typeof acceptOwnership!=='function'||typeof observeHandoff!=='function'))throw Error('Protected ownership transfer requires a handoff observer.');
 const lose=()=>{failed=true;};
 client.on('error',lose);client.on('end',lose);
 const protectedLocal=async()=>{
  if(failed||await assertLocal(incidentDigest)!==true||await assertContinuous()!==true||failed)throw Error('Continuous recovery protection unavailable.');
 };
 const identity=async()=>{
  const q=await client.query('SELECT pg_backend_pid() AS pid, backend_start::text AS started, current_database() AS database, system_identifier::text AS "systemIdentifier", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_stat_activity CROSS JOIN pg_control_system() WHERE pid=pg_backend_pid()');
  const r=q.rows?.[0];
  if(q.rows?.length!==1||!ownerOk(r)||r.pid===witness.pid||r.pid===original.pid||Object.keys(database).some(k=>r[k]!==database[k]))throw Error('Candidate database identity differs.');
  const observed={pid:r.pid,started:r.started};
  if(owner&&!isDeepStrictEqual(observed,owner))throw Error('Candidate session replaced.');
  return observed;
 };
 const quiet=async()=>{
  await client.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
  const q=await client.query("SELECT (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible, NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid() AND NOT (pid=$1::integer AND backend_start=$2::timestamptz AND state='idle')) AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet, EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=$3::oid AND l.objid=$4::oid AND l.objsubid=2 AND l.mode='ShareLock' AND l.granted AND l.pid=$1::integer AND a.backend_start=$2::timestamptz) AS witness",[witness.pid,witness.started,HANDOFF_CLASS,HANDOFF_ID]);
  if(q.rows?.length!==1||q.rows[0]?.visible!==true||q.rows[0]?.quiet!==true||q.rows[0]?.witness!==true)throw Error('Other database sessions or uncertain transactions detected.');
 };
 const own=async(ids)=>{
  const q=await client.query("SELECT ARRAY(SELECT objid::int FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid IN (1,2,3) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid() ORDER BY objid) AS locks",[HANDOFF_CLASS]);
  if(q.rows?.length!==1||!isDeepStrictEqual(q.rows[0]?.locks,ids))throw Error('Candidate writer or transaction fence lost.');
 };
 const check=async(ids=[WRITER_ID,TRANSACTION_FENCE_ID])=>{await protectedLocal();await identity();await own(ids);await quiet();await protectedLocal();};
 try{
  await protectedLocal();await client.connect();owner=await identity();await quiet();
  for(const id of [WRITER_ID,TRANSACTION_FENCE_ID]){
   const q=await client.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id]);
   if(q.rows?.length!==1||q.rows[0]?.acquired!==true)throw Error('Outstanding writer or transaction prevents replacement.');
  }
  await check();
  await client.query('BEGIN');begun=true;
  await client.query("SET LOCAL lock_timeout='5s'");
  const tables=(await client.query(tableSql)).rows;
  if(!Array.isArray(tables)||!tables.length||tables.some(r=>r.schemaname!=='public'||typeof r.tablename!=='string'||!r.tablename))throw Error('Managed public tables unavailable.');
  await client.query('LOCK TABLE '+tables.map(r=>ident(r.schemaname)+'.'+ident(r.tablename)).join(',')+' IN SHARE MODE NOWAIT');
  const verify=async()=>{
   await check();
   if(!isDeepStrictEqual((await client.query(tableSql)).rows,tables))throw Error('Protected table set changed.');
   const q=await client.query("SELECT count(DISTINCT c.oid)::int AS count FROM pg_locks l JOIN pg_class c ON c.oid=l.relation JOIN pg_namespace n ON n.oid=c.relnamespace WHERE l.pid=pg_backend_pid() AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.locktype='relation' AND l.mode='ShareLock' AND l.granted AND n.nspname='public' AND c.relkind IN ('r','p')");
   if(q.rows?.length!==1||q.rows[0]?.count!==tables.length)throw Error('Protected table locks lost.');
  };
  await verify();
  const rebuilt=await reconstruct(client,verify),p=rebuilt?.observation;
  if(!rebuilt?.state||p?.state!=='hydration-state-reconstruction-verified'||p.queryCount!==18||p.observationVersion!==2||p.stateReconstructed!==true||!hex(p.observationDigest)||p.applicationHydrated!==false||p.startupAllowed!==false||p.recoveryAllowed!==false||p.automaticReplayAllowed!==false)throw Error('Protected candidate reconstruction unavailable.');
  await verify();
  await client.query('ROLLBACK');begun=false;
  await check();
  const receipt={schema:1,state:'continuity-candidate-observed',incidentDigest,backendPid:owner.pid,queryCount:p.queryCount,tableCount:tables.length,observationDigest:p.observationDigest,...blocked};
  if(observeHandoff){
   // Rollback completed above. The independent gate remains held; release
   // only the candidate's exclusive transaction fence, never its writer.
   const released=await client.query('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[HANDOFF_CLASS,TRANSACTION_FENCE_ID]);
   if(released.rows?.length!==1||released.rows[0]?.released!==true)throw Error('Candidate fence release not verified.');
   const verifyHandoff=()=>check([WRITER_ID]);
   await verifyHandoff();
   const observation=Object.freeze({...receipt,kind:'continuity-writer-handoff-observation',backendStarted:owner.started,guardianPid:witness.pid,guardianStarted:witness.started,writerRetained:true,transactionFenceReleased:true});
   if(await observeHandoff(observation,verifyHandoff)!==true)throw Error('Candidate handoff observation not retained.');
   await verifyHandoff();
   const result={...receipt,handoffObserved:true,writerRetainedDuringHandoff:true};
   if(acceptOwnership){
    // The recipient must install its own failure listeners and take ownership
    // synchronously. No promise, no await, and no gap in writer ownership.
    // This transfers the connection, NOT authority to admit business traffic.
    if(failed||acceptOwnership(Object.freeze({client,state:rebuilt.state,observation}))!==true||failed)throw Error('Candidate ownership transfer not accepted.');
    retained=true;
    return {...result,writerOwnershipTransferred:true};
   }
   return result;
  }
  return receipt;
 }finally{
  try{if(begun)await client.query('ROLLBACK');}
  finally{try{if(!retained)await client.end();}finally{client.off('error',lose);client.off('end',lose);}}
 }
}

export function observeContinuityProtectedCandidate(options){
 return inspectCandidate(options,undefined);
}
// Production cannot use this entry until the full native operational
// release and separate idle publication policy have been accepted.
export async function transferLiveContinuityWriter(options,acceptOwnership){
 if(!writerLossClosureEnabled||!interruptedOperationalReleaseEnabled||!liveIdleOperationalPublicationEnabled)throw Error('Live writer transfer awaits native acceptance.');
 if(typeof acceptOwnership!=='function')throw Error('Ownership recipient required.');
 return inspectCandidate(options,acceptOwnership);
}
export async function rehearseContinuityWriterTransfer(options,acceptOwnership){
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.platform!=='linux'||process.env.DATABASE_URL!=='postgresql://postgres:ci-continuity-only@127.0.0.1:55433/hardware_pos_ars')throw Error('Disposable hosted continuity CI required.');
 if(typeof acceptOwnership!=='function'||options?.client?.connectionParameters?.database!=='hardware_pos_ars'||options.client.connectionParameters.host!=='127.0.0.1'||options.client.connectionParameters.port!==55433)throw Error('Disposable writer recipient required.');
 return inspectCandidate(options,acceptOwnership);
}
