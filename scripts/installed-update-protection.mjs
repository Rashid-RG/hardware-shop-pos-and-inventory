// Internal PostgreSQL transition scope for installed coordinator adapters.
// Never grants startup authority. Caller must retain platform mutex and durable
// maintenance evidence; only an authenticated process adapter may use transfer.
import {acquireHandoffGate,acquireMaintenanceTransactionFence,assertMaintenanceOwner,assertGateOwner,GateOwnershipError,HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from './database-handoff-gate.mjs';
import {startProtectionHeartbeat,observeStableProtection} from './protection-heartbeat.mjs';
import {ProtectedChildTransportError} from './protected-child-transport-error.mjs';
const lockIds=[WRITER_ID,TRANSACTION_FENCE_ID];
const supported=['hardware_pos','hardware_pos_ars','hardware_pos_ci'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export async function withInstalledUpdateProtection(client,expected,{assertMaintenanceHold,authenticateChild,verifyChildStopped,work}){
 if(!supported.includes(expected?.database)||typeof expected.databaseOid!=='string'||!/^\d{1,10}$/.test(expected.databaseOid)||typeof expected.systemIdentifier!=='string'||!/^\d{1,20}$/.test(expected.systemIdentifier)||typeof client?.connect!=='function'||typeof client?.end!=='function'||typeof client?.release==='function'||![assertMaintenanceHold,authenticateChild,verifyChildStopped,work].every(f=>typeof f==='function'))throw Error('Dedicated update protection and bound maintenance evidence required.');
 const abort=new AbortController();
 let owner,active=false,phase='initial',child,transferring=false,checking=false,heartbeat,transitionEpoch=0;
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
  if(phase==='child-recovery-required')throw Error('Failed protected child requires verified shutdown and reclaim.');
  checking=true;
  try{
   if(phase==='coordinator')await all();
   else if(phase==='child')await childLocks();
   else if(['child-initializing','child-commit-verified'].includes(phase))await childLocks(false);
   else throw Error('Update writer ownership uncertain.');
   return true;
  }catch(error){
   // Only a definitive absent lease observation before committing can be
   // recovered. A query error, lost gate, failed hold, or uncertain commit
   // irrevocably invalidates this scope.
   if(error instanceof GateOwnershipError&&['child','child-initializing'].includes(phase)&&!abort.signal.aborted){
    try{await gate();phase='child-recovery-required';}catch{lose();}
   }else lose();
   throw error;
  }finally{checking=false;}
 };
 // Only private transport exceptions after authenticated handoff can enter
 // recovery. Never relabel SQL errors, malformed proof or failed unlocks.
 const invokeChild=async callback=>{
  try{return await callback(child);}
  catch(error){
   if(error instanceof ProtectedChildTransportError&&!abort.signal.aborted){
    try{await gate();phase='child-recovery-required';}catch{lose();}
   }
   throw error;
  }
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
  // The gate is required in every phase, including writer transfer. Do not
  // use the non-reentrant stage verifier here: it would race legitimate
  // ownership transitions. PostgreSQL serializes queries on this session.
  heartbeat=startProtectionHeartbeat({
   observe:()=>observeStableProtection({
    observeGate:async()=>{await gate();return true;},
    // Before commit a failed child is recoverable under the intact gate.
    // Its exact writer is checked at each protected stage and by its own
    // watchdog. Stable coordinator ownership and post-commit child ownership
    // must instead fail closed even while the foreground stage is idle.
    snapshot:()=>transferring?null:phase==='coordinator'?{epoch:transitionEpoch,leases:lockIds.map(lockId=>({owner,lockId}))}:phase==='child-commit-verified'?{epoch:transitionEpoch,leases:[{owner:child,lockId:WRITER_ID}]}:null,
    observeLease:lease=>assertGateOwner(client,lease.owner,{lockClass:HANDOFF_CLASS,lockId:lease.lockId}),
    isMissing:error=>error instanceof GateOwnershipError
   }),onLoss:lose
  });
  const scope=Object.freeze({
   signal:abort.signal,owner,assertActive:verify,
   async transferToChild(binding,accept){
    if(transferring||checking||phase!=='coordinator'||typeof accept!=='function'||!Number.isSafeInteger(binding?.pid)||binding.pid<1||!hex(binding.digest))throw Error('Invalid update transfer request.');
    transitionEpoch++;transferring=true;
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
     if(await invokeChild(accept)!==true)throw Error('Child transfer unconfirmed.');
     await childLocks();phase='child';return true;
    }catch(error){if(phase!=='child-recovery-required')lose();throw error;}finally{transferring=false;}
   },
   // Only after the coordinator has independently observed BOTH child locks
   // may the authenticated transport acknowledge startup. The child's
   // exclusive fence must then be released for its normal fenced transactions.
   // Retain gate and writer checks throughout; no business activation granted.
   async allowChildInitialization(acknowledge){
    if(transferring||checking||phase!=='child'||typeof acknowledge!=='function')throw Error('Invalid child initialization request.');
    transitionEpoch++;transferring=true;
    try{
     await childLocks();
     if(await invokeChild(acknowledge)!==true)throw Error('Child initialization acknowledgement unconfirmed.');
     await childLocks(false);
     phase='child-initializing';
     return true;
    }catch(error){if(phase!=='child-recovery-required')lose();throw error;}finally{transferring=false;}
   },
   // Verify a durable terminal journal while the authenticated child still
   // owns the writer and the coordinator retains the gate. This is evidence
   // for the subsequent operational activation protocol, NOT a live grant.
   async verifyChildCommit({before,terminal,readJournal,selectedDigest,verifyReadiness}={}){
    if(transferring||checking||phase!=='child-initializing'||![readJournal,selectedDigest,verifyReadiness].every(f=>typeof f==='function'))throw Error('Invalid protected commit request.');
    transitionEpoch++;transferring=true;
    try{
     const keys=['id','previous','candidate','backup'];
     if(before?.schema!==1||terminal?.schema!==1||before.phase!=='committing'||!['completed','rolled-back'].includes(terminal.phase)||typeof before.id!=='string'||!/^[a-f0-9]{32}$/.test(before.id)||![before.previous,before.candidate,before.backup,before.revision,terminal.revision].every(hex)||before.previous===before.candidate||before.revision===terminal.revision||!Number.isSafeInteger(before.sequence)||before.sequence<1||terminal.sequence!==before.sequence+1||!keys.every(k=>before[k]===terminal[k]))throw Error('Invalid durable commit evidence.');
     const target=terminal.phase==='completed'?before.candidate:before.previous;
     const prior=terminal.phase==='completed'?'candidate-ready':'previous-ready';
     if(child.digest!==target||before.prior!==prior||terminal.prior!=='committing')throw Error('Commit release binding mismatch.');
     const verifyEvidence=async()=>{
      await childLocks(false);
      // A normal scope.assertActive() is deliberately non-reentrant during
      // transfer/commit. Supply a short-lived, read-only observation guard
      // instead of asking the archive reader to bypass protection.
      let reading=true,guardBusy=false;
      const assertCommitReadActive=async()=>{
       if(!reading||guardBusy||phase!=='child-initializing'||!transferring)throw Error('Commit journal observation scope unavailable.');
       guardBusy=true;
       try{await childLocks(false);if(!reading)throw Error('Commit journal observation expired.');return true;}
       catch(error){lose();throw error;}
       finally{guardBusy=false;}
      };
      let actual;
      try{actual=await readJournal(assertCommitReadActive);}
      finally{reading=false;}
      if(actual?.schema!==1||actual.phase!==terminal.phase||actual.revision!==terminal.revision||actual.sequence!==terminal.sequence||actual.prior!=='committing'||!keys.every(k=>actual[k]===terminal[k]))throw Error('Durable terminal journal not verified.');
      if(await selectedDigest()!==target)throw Error('Committed release selection mismatch.');
      if(await verifyReadiness(child)!==true)throw Error('Committed child readiness unverified.');
      await childLocks(false);
     };
     await verifyEvidence();await verifyEvidence();
     phase='child-commit-verified';
     return Object.freeze({id:terminal.id,revision:terminal.revision,digest:target,processPid:child.processPid,status:terminal.phase,activationAllowed:false});
    }catch(error){lose();throw error;}finally{transferring=false;}
   },
   // Recovery-only operation. No journal or pointer mutations may occur until
   // the exact child is stopped and both database leases are reclaimed.
   async recoverFailedCandidate(stop){
    ensure();
    if(transferring||checking||typeof stop!=='function')throw Error('Invalid failed candidate recovery request.');
    if(phase==='coordinator'){await verify();return false;}
    if(!['child','child-initializing','child-recovery-required'].includes(phase))throw Error('Failed candidate cannot be recovered in this phase.');
    transitionEpoch++;transferring=true;
    try{
     await gate();
     if(await stop(child)!==true)throw Error('Failed candidate shutdown unconfirmed.');
     await gate();
     if(await verifyChildStopped(child)!==true)throw Error('Child shutdown unconfirmed.');
     await gate();phase='reclaiming';
     for(const id of lockIds){await acquire(id);await gate();}
     await all();child=undefined;phase='coordinator';return true;
    }catch(error){lose();throw error;}finally{transferring=false;}
   },
   async reclaimAfterStop(){
    if(transferring||checking||!['child','child-initializing','child-commit-verified'].includes(phase))throw Error('Invalid update reclaim request.');
    transitionEpoch++;transferring=true;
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
  heartbeat?.stop();active=false;lose();
  try{await client.end();}finally{client.off('error',lose);client.off('end',lose);}
 }
}
