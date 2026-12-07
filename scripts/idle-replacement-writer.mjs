// Protected candidate writer for an already verified idle recovery.
// No marker clearance, operational activation, live restore or transaction replay.
// Caller must keep native/local incident protection across the entire scope.
import {acquireHandoffGate,acquireMaintenanceTransactionFence,assertMaintenanceOwner,HANDOFF_CLASS,WRITER_ID} from './database-handoff-gate.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {isDeepStrictEqual} from 'node:util';
import {rehearseIdleWriterHandoff} from './idle-writer-handoff-rehearsal.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false,automaticReplayAllowed:false};
const validDb=d=>d?.database==='hardware_pos_ars'&&/^\d{1,20}$/.test(d.systemIdentifier??'')&&/^\d{1,10}$/.test(d.databaseOid??'');
// A new candidate must be created by the registered database host, not a pool.
export async function withIdleReplacementWriter({client,previousClient,expected,preparation,assertLocal,reconstruct,observe,observeHandoff}){
 if(!client||client===previousClient||typeof client.release==='function'||typeof client.connect!=='function'||typeof client.end!=='function'||typeof client.on!=='function'||typeof client.off!=='function'||!validDb(expected)||preparation?.state!=='idle-preparation-verified'||!hex(preparation.incidentDigest)||!hex(preparation.baselineDigest)||!hex(preparation.hydrationReceiptDigest)||preparation.startupAllowed!==false||preparation.recoveryAllowed!==false||preparation.operationalReady!==false||preparation.accountingVerified!==false||preparation.automaticReplayAllowed!==false||typeof assertLocal!=='function'||typeof reconstruct!=='function'||typeof observe!=='function')throw Error('Bound idle replacement writer required.');
 if(observeHandoff!==undefined&&typeof observeHandoff!=='function')throw Error('Invalid handoff observer.');
 const binding=Object.freeze({database:expected.database,systemIdentifier:expected.systemIdentifier,databaseOid:expected.databaseOid});
 const incident=Object.freeze({incidentDigest:preparation.incidentDigest,baselineDigest:preparation.baselineDigest,hydrationReceiptDigest:preparation.hydrationReceiptDigest});
 const controller=new AbortController();
 let owner,failed=false,active=false;
 const lose=()=>{failed=true;controller.abort();};
 client.on('error',lose);client.on('end',lose);
 const checkLocal=async()=>{if(failed||await assertLocal(incident)!==true||failed)throw Error('Local recovery protection unavailable.');};
 const identity=async()=>{
  const q=await client.query('SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()');
  if(q.rows?.length!==1||!isDeepStrictEqual(q.rows[0],binding))throw Error('Replacement database identity differs.');
 };
 const assertActive=async()=>{
  if(!active||failed)throw Error('Replacement writer unavailable.');
  await checkLocal();await assertMaintenanceOwner(client,owner);await identity();await checkLocal();
  return true;
 };
 try{
  await checkLocal();await client.connect();await identity();
  await acquireHandoffGate(client);
  const writer=await client.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,WRITER_ID]);
  if(writer.rows?.length!==1||writer.rows[0]?.acquired!==true||failed)throw Error('Replacement writer unavailable.');
  await acquireMaintenanceTransactionFence(client);
  owner=await assertMaintenanceOwner(client);
  if(owner.database!==binding.database||owner.databaseOid!==binding.databaseOid||failed)throw Error('Replacement owner differs.');
  active=true;await assertActive();
  const session=Object.freeze({owner,signal:controller.signal,assertActive});
  const result=await withMaintenanceTableFence(client,session,fence=>withExclusiveDesktopReview(client,fence,async scope=>{
   // Fingerprint/reconstruction comparison belongs to the trusted caller.
   // This scope does not publish the returned business state to live routes.
   const verify=async()=>{await scope.assertActive();await assertActive();};
   await verify();
   const rebuilt=await reconstruct(client,verify,incident,scope.signal);
   const proof=rebuilt?.observation;
   if(!rebuilt?.state||proof?.state!=='hydration-state-reconstruction-verified'||proof.queryCount!==18||proof.stateReconstructed!==true||proof.observationVersion!==2||!hex(proof.observationDigest)||proof.applicationHydrated!==false||proof.startupAllowed!==false||proof.recoveryAllowed!==false||proof.automaticReplayAllowed!==false)throw Error('Replacement reconstruction unavailable.');
   await verify();
   const observed=await observe(Object.freeze({incident,owner,observation:proof,assertActive:verify,signal:controller.signal}));
   if(observed!==true)throw Error('Replacement observation not retained.');
   await verify();
   return {schema:1,state:'replacement-writer-observed',incidentDigest:incident.incidentDigest,observationDigest:proof.observationDigest,backendPid:owner.pid,queryCount:18,...blocked};
  }));
  await assertActive();
  if(observeHandoff){
   // The table transaction is now rolled back. Rehearse the normal startup
   // lock transition without exposing this candidate to the business server.
   const handoff=await rehearseIdleWriterHandoff(client,owner,{
    signal:controller.signal,
    assertLocal:async()=>{await checkLocal();await identity();await checkLocal();return true;},
    observe:observeHandoff
   });
   return {...result,handoffRehearsed:true,writerRetainedDuringHandoff:handoff.writerRetained};
  }
  return result;
 }finally{
  active=false;controller.abort();
  try{await client.end();}finally{client.off('error',lose);client.off('end',lose);}
 }
}
