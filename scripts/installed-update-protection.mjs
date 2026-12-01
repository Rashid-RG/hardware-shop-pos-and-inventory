// Internal PostgreSQL transition scope for installed coordinator adapters.
// Never grants startup authority. Caller must retain platform mutex and durable
// maintenance evidence; only an authenticated process adapter may use transfer.
import {acquireHandoffGate,acquireMaintenanceTransactionFence,assertMaintenanceOwner,assertGateOwner,HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from './database-handoff-gate.mjs';
const lockIds=[WRITER_ID,TRANSACTION_FENCE_ID];
const supported=['hardware_pos','hardware_pos_ars','hardware_pos_ci'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export async function withInstalledUpdateProtection(client,expected,{assertMaintenanceHold,authenticateChild,verifyChildStopped,work}){
 if(!supported.includes(expected?.database)||typeof expected.databaseOid!=='string'||!/^\d{1,10}$/.test(expected.databaseOid)||typeof expected.systemIdentifier!=='string'||!/^\d{1,20}$/.test(expected.systemIdentifier)||typeof client?.connect!=='function'||typeof client?.end!=='function'||typeof client?.release==='function'||![assertMaintenanceHold,authenticateChild,verifyChildStopped,work].every(f=>typeof f==='function'))throw Error('Dedicated update protection and bound maintenance evidence required.');
 const abort=new AbortController();
 let owner,active=false,phase='initial',child,transferring=false,checking=false;
 const lose=()=>{abort.abort();};
 client.on('error',lose);client.on('end',lose);
 const ensure=()=>{if(!active||abort.signal.aborted)throw Error('Update protection lost.');};
 const identity=async()=>{
  const {rows}=await client.query("SELECT current_database() AS database, system_identifier::text AS system_identifier, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid FROM pg_control_system()");
  const r=rows[0];if(rows.length!==1||r.database!==expected.database||r.database_oid!==expected.databaseOid||r.system_identifier!==expected.systemIdentifier)throw Error('Update database identity mismatch.');
 };
 const gate=async()=>{
  ensure();
  if(await assertMaintenanceHold()!==true)throw Error('Durable maintenance hold unavailable.');
  await assertGateOwner(client,owner,{lockClass:HANDOFF_CLASS,lockId:HANDOFF_ID});
  ensure();
 };
 const all=async()=>{await gate();await assertMaintenanceOwner(client,owner);ensure();};
 const childLocks=async(requireFence=true)=>{
  await gate();
  if(!child)throw Error('Missing authenticated child identity.');
  for(const lockId of requireFence?lockIds:[WRITER_ID])await assertGateOwner(client,child,{lockClass:HANDOFF_CLASS,lockId});
  ensure();
 };
 const verify=async()=>{
  if(checking||transferring)throw Error('Update protection transition in progress.');
  checking=true;
  try{
   if(phase==='coordinator')await all();
   else if(phase==='child')await childLocks();
   else if(phase==='child-initializing')await childLocks(false);
   else throw Error('Update writer ownership uncertain.');
   return true;
  }catch(error){lose();throw error;}finally{checking=false;}
 };
 const acquire=async id=>{
  const r=await client.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id]);
  if(r.rows[0]?.acquired!==true)throw Error('Update writer or fence unavailable.');
 };
 const release=async id=>{
  const r=await client.query('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[HANDOFF_CLASS,id]);
  if(r.rows[0]?.released!==true)throw Error('Update lease release not verified.');
 };
 try{
  await client.connect();await identity();
  if(await assertMaintenanceHold()!==true||abort.signal.aborted)throw Error('Durable maintenance hold unavailable.');
  await acquireHandoffGate(client);await acquire(WRITER_ID);await acquireMaintenanceTransactionFence(client);
  owner=await assertMaintenanceOwner(client);
  if(owner.database!==expected.database||owner.databaseOid!==expected.databaseOid)throw Error('Update database binding mismatch.');
  active=true;phase='coordinator';await verify();
  const scope=Object.freeze({
   signal:abort.signal,owner,assertActive:verify,
   async transferToChild(binding,accept){
    if(transferring||checking||phase!=='coordinator'||typeof accept!=='function'||!Number.isSafeInteger(binding?.pid)||binding.pid<1||!hex(binding.digest))throw Error('Invalid update transfer request.');
    transferring=true;
    try{
     await all();
     // The trusted transport must prove the exact child process and its
     // dedicated database session before we release either writer lease.
     const proof=await authenticateChild(Object.freeze({...binding}));
     if(proof?.authenticated!==true||proof.pid!==binding.pid||proof.digest!==binding.digest||proof.database!==expected.database||proof.databaseOid!==expected.databaseOid||proof.systemIdentifier!==expected.systemIdentifier||!Number.isSafeInteger(proof.backendPid)||proof.backendPid<1||proof.backendPid===owner.pid||typeof proof.started!=='string'||!proof.started||proof.started.length>128)throw Error('Child authentication or database binding failed.');
     child=Object.freeze({pid:proof.backendPid,started:proof.started,processPid:proof.pid,digest:proof.digest});
     await all();phase='transferring';
     for(const id of [TRANSACTION_FENCE_ID,WRITER_ID]){await release(id);await gate();}
     // No gate unlock here. Accept must wait for verified child acquisition.
     if(await accept(child)!==true)throw Error('Child transfer unconfirmed.');
     await childLocks();phase='child';return true;
    }catch(error){lose();throw error;}finally{transferring=false;}
   },
   // Only after the coordinator has independently observed BOTH child locks
   // may the authenticated transport acknowledge startup. The child's
   // exclusive fence must then be released for its normal fenced transactions.
   // Retain gate and writer checks throughout; no business activation granted.
   async allowChildInitialization(acknowledge){
    if(transferring||checking||phase!=='child'||typeof acknowledge!=='function')throw Error('Invalid child initialization request.');
    transferring=true;
    try{
     await childLocks();
     if(await acknowledge(child)!==true)throw Error('Child initialization acknowledgement unconfirmed.');
     await childLocks(false);
     phase='child-initializing';
     return true;
    }catch(error){lose();throw error;}finally{transferring=false;}
   },
   async reclaimAfterStop(){
    if(transferring||checking||!['child','child-initializing'].includes(phase))throw Error('Invalid update reclaim request.');
    transferring=true;
    try{
     // The child may already be stopped: verify the gate, not the exited
     // child's locks. The authenticated adapter must confirm termination.
     await gate();
     if(await verifyChildStopped(child)!==true)throw Error('Child shutdown unconfirmed.');
     await gate();phase='reclaiming';
     for(const id of lockIds){await acquire(id);await gate();}
     await all();child=undefined;phase='coordinator';return true;
    }catch(error){lose();throw error;}finally{transferring=false;}
   }
  });
  const result=await work(scope);
  await verify();
  // Until operational commit is integrated, the coordinator cannot return
  // successfully while a protected child owns the writer.
  if(phase!=='coordinator')throw Error('Protected child still owns the writer; operational commit unavailable.');
  return result;
 }finally{
  active=false;lose();
  try{await client.end();}finally{client.off('error',lose);client.off('end',lose);}
 }
}
