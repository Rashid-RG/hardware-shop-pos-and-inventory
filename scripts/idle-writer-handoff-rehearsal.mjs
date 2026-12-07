// Readiness-only rehearsal. Never admits business traffic or clears evidence.
// Caller owns the same fresh dedicated candidate and native incident mutex.
import {HANDOFF_CLASS,WRITER_ID,HANDOFF_ID,TRANSACTION_FENCE_ID,assertMaintenanceOwner} from './database-handoff-gate.mjs';
import {assertDesktopReviewQuiet} from './desktop-exclusive-review.mjs';
import {isDeepStrictEqual} from 'node:util';
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false});
export async function rehearseIdleWriterHandoff(client,owner,{assertLocal,signal,observe}){
 if(!Number.isSafeInteger(owner?.pid)||owner.pid<1||typeof owner.started!=='string'||!owner.started||owner.database!=='hardware_pos_ars'||!/^\d{1,10}$/.test(owner.databaseOid??'')||!signal||typeof assertLocal!=='function'||typeof observe!=='function')throw Error('Protected candidate handoff required.');
 const identity=Object.freeze({...owner});
 const local=async()=>{signal.throwIfAborted();if(await assertLocal()!==true)throw Error('Local recovery protection unavailable.');signal.throwIfAborted();};
 const check=async(ids)=>{
  await local();
  // Check the exact candidate identity and every remaining exclusive lock.
  // An unlocked writer or a silently reacquired transition lock fails closed.
  const q=await client.query("SELECT pg_backend_pid() AS pid, backend_start::text AS started, current_database() AS database, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\", ARRAY(SELECT objid::int FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid IN (1,2,3) AND objsubid=2 AND mode='ExclusiveLock' AND granted ORDER BY objid) AS locks FROM pg_stat_activity WHERE pid=pg_backend_pid()",[HANDOFF_CLASS]);
  const row=q.rows?.[0];
  if(q.rows?.length!==1||['pid','started','database','databaseOid'].some(k=>row?.[k]!==identity[k])||!isDeepStrictEqual(row.locks,ids))throw Error('Candidate handoff ownership differs.');
  await assertDesktopReviewQuiet(client);await local();
 };
 const release=async id=>{
  await local();
  const q=await client.query('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[HANDOFF_CLASS,id]);
  if(q.rows?.length!==1||q.rows[0]?.released!==true)throw Error('Candidate handoff release unverified.');
  await local();
 };
 await local();await assertMaintenanceOwner(client,identity);
 await check([WRITER_ID,HANDOFF_ID,TRANSACTION_FENCE_ID]);
 await release(TRANSACTION_FENCE_ID);
 await check([WRITER_ID,HANDOFF_ID]);
 await release(HANDOFF_ID);
 await check([WRITER_ID]);
 const receipt=Object.freeze({schema:1,state:'idle-writer-handoff-rehearsed',backendPid:identity.pid,backendStarted:identity.started,writerRetained:true,transitionLocksReleased:true,...blocked});
 if(await observe(receipt)!==true)throw Error('Handoff observation not retained.');
 await check([WRITER_ID]);
 return receipt;
}
