// A second dedicated connection rehearses takeover under the original gate.
// The coordinator keeps every table SHARE lock. The probe is read-only,
// never serves traffic and must give both advisory leases back before return.
import {isDeepStrictEqual as same} from 'node:util';
import {HANDOFF_CLASS,WRITER_ID,TRANSACTION_FENCE_ID,assertGateOwner,
 assertMaintenanceOwner} from './database-handoff-gate.mjs';
import {verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {checkHeldRecords} from './windows-held-timeout-review.mjs';

function requireProof(ok){
 if(ok!==true)throw Object.assign(Error('Held writer probe interrupted.'),{reviewCode:'WRITER-PROBE'});
}
const leases=[WRITER_ID,TRANSACTION_FENCE_ID];
async function change(client,id,acquire){
 const fn=acquire?'pg_try_advisory_lock':'pg_advisory_unlock';
 const q=await client.query('SELECT pg_catalog.'+fn+'($1::integer,$2::integer) AS ok',[HANDOFF_CLASS,id]);
 requireProof(q.rows.length===1&&q.rows[0].ok);
}
async function pairOnly(client,peer){
 await client.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
 const {rows}=await client.query(`SELECT
  (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE')
   FROM pg_catalog.pg_roles WHERE rolname=current_user) AS visible,
  NOT EXISTS (SELECT 1 FROM pg_catalog.pg_prepared_xacts WHERE database=current_database()) AS quiet,
  (SELECT count(*)=1 AND bool_and(pid=$1 AND backend_start=$2::timestamptz)
   FROM pg_catalog.pg_stat_activity WHERE datname=current_database()
   AND backend_type='client backend' AND pid<>pg_backend_pid()) AS paired`,[peer.pid,peer.started]);
 requireProof(same(rows,[{visible:true,quiet:true,paired:true}]));
}

// Must be called inside withExclusiveDesktopReview and withMaintenanceTableFence.
// Any failure unwinds the enclosing transaction and both dedicated sessions.
// Do not attempt a second transfer or a recovery write on an uncertain result.
export async function probeHeldWriter({client,scope,expected,incident,receipt,createClient,assertCurrent}){
 await scope.assertActive();
 const owner=await assertMaintenanceOwner(client,scope.owner);
 requireProof(await assertCurrent());
 const peer=createClient();
 requireProof(peer!==client&&typeof peer.release!=='function');
 let lost=false;
 const lose=()=>{lost=true;};
 peer.on('error',lose);
 peer.on('end',lose);
 try{
  await peer.connect();
  await peer.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await peer.query("SET LOCAL statement_timeout='15s'");
  await peer.query('SET LOCAL search_path=pg_catalog');
  await verifyDesktopSessionDatabase(peer,{database:expected});
  const {rows}=await peer.query(`SELECT pid,backend_start::text AS started FROM pg_catalog.pg_stat_activity
    WHERE pid=pg_backend_pid() AND current_setting('transaction_read_only')='on'`);
  const target=rows[0];
  requireProof(rows.length===1&&target.pid===peer.processID&&target.pid!==owner.pid);
  const guard=async()=>{
   requireProof(!lost&&!scope.signal.aborted&&await assertCurrent());
   await pairOnly(client,target);
   await assertGateOwner(client,owner);
   await assertGateOwner(peer,owner);
   requireProof(!lost&&!scope.signal.aborted);
  };
  const verify=async holder=>{
   await guard();
   for(const lockId of leases)await assertGateOwner(client,holder,{lockClass:HANDOFF_CLASS,lockId});
  };
  const transfer=async(from,to,holder)=>{
   for(const id of [...leases].reverse()){await change(from,id,false);await guard();}
   for(const id of leases){await change(to,id,true);await guard();}
   await verify(holder);
  };
  await verify(owner);
  await transfer(client,peer,target);
  requireProof(await checkHeldRecords(peer,incident,receipt)==='no-uncertain-send-observed');
  await verify(target);
  await transfer(peer,client,owner);
  await peer.query('ROLLBACK');
  requireProof(!lost);
 }finally{
  await peer.end();
  peer.off('error',lose);
  peer.off('end',lose);
 }
 await scope.assertActive();
 await assertMaintenanceOwner(client,owner);
 requireProof(await assertCurrent());
 return Object.freeze({state:'held-writer-probe-complete',writerReclaimed:true,
  startupAllowed:false,recoveryAllowed:false,approvalGranted:false,automaticReplayAllowed:false,
  operationalReady:false,businessTrafficAllowed:false,accountingVerified:false});
}
