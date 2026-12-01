// Shared update lifecycle engine. No production entry point until trusted
// platform adapters can guarantee continuous protection and durable recovery.
const phases=new Set(['prepared','switching','candidate-selected','candidate-ready','committing','completed','rollback-required','previous-selected','previous-ready','rolled-back','manual-recovery-required']);
const terminal=new Set(['completed','rolled-back']);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const valid=x=>x?.schema===1&&typeof x.id==='string'&&/^[a-f0-9]{32}$/.test(x.id)&&digest(x.previous)&&digest(x.candidate)&&x.previous!==x.candidate&&digest(x.backup)&&phases.has(x.phase);
const same=(a,b)=>valid(a)&&valid(b)&&['id','previous','candidate','backup'].every(k=>a[k]===b[k]);
const sameRevision=(a,b)=>same(a,b)&&a.phase===b.phase&&a.revision===b.revision&&a.sequence===b.sequence;
const advanced=(before,after)=>before.revision===undefined&&before.sequence===undefined?after.revision===undefined&&after.sequence===undefined:digest(before.revision)&&digest(after.revision)&&before.revision!==after.revision&&Number.isSafeInteger(before.sequence)&&before.sequence>0&&after.sequence===before.sequence+1;
const requireTrue=(value,message)=>{if(value!==true)throw Error(message);};
export async function coordinateInstalledUpdate(adapter,{confirmation,recover=false,recoverPrepared=false}={}){
 if(confirmation!=='INSTALL VERIFIED UPDATE')throw Error('Explicit update authorization required.');
 // Adapter must hold the platform mutex plus the continuously owned database
 // transition gate; a historical receipt or boolean is not a production grant.
 return adapter.withProtection(async protection=>{
  const check=async()=>{if(protection.signal?.aborted)throw Error('Update protection lost.');requireTrue(await protection.assertActive(),'Update protection unavailable.');if(protection.signal?.aborted)throw Error('Update protection lost.');};
  await check();
  let journal=await adapter.readJournal();
  if(!valid(journal))throw Error('Invalid update journal.');
  journal=Object.freeze({...journal});
  const verify=async()=>{
   await check();
   const current=await adapter.readJournal();
   if(!sameRevision(journal,current))throw Error('Update journal changed.');
   requireTrue(await adapter.verifyBackup(journal),'Verified recovery backup required.');
   requireTrue(await adapter.verifyReleases(journal),'Release identity or compatibility mismatch.');
   await check();
  };
  const record=async phase=>{
   await check();
   const next=Object.freeze({...journal,phase});
   requireTrue(await adapter.appendJournal(journal,next),'Durable journal advancement failed.');
   const persisted=await adapter.readJournal();
   if(!same(next,persisted)||persisted.phase!==phase||!advanced(journal,persisted))throw Error('Durable journal verification failed.');
   journal=Object.freeze({...persisted});await check();
  };
  const selected=async()=>{await check();const value=await adapter.selectedDigest();if(![journal.previous,journal.candidate].includes(value))throw Error('Unknown active release.');return value;};
  const stop=async()=>{await check();requireTrue(await adapter.stopAndVerify(),'Application shutdown unconfirmed.');await check();};
  const select=async target=>{
   const current=await selected();
   if(current!==target){await check();requireTrue(await adapter.selectRelease(current,target,journal),'Atomic release selection failed.');}
   if(await selected()!==target)throw Error('Release selection not verified.');
  };
  const start=async target=>{
   await check();
   // Start in protected readiness mode only; no business traffic or scheduled
   // tasks until commit. Adapter must bind PID, version, release and database.
   const receipt=await adapter.startProtected(target,journal,protection);
   if(receipt?.digest!==target||!Number.isSafeInteger(receipt.pid)||receipt.pid<1)throw Error('Invalid protected startup identity.');
   requireTrue(await adapter.verifyReadiness(receipt,journal,protection),'Protected readiness failed.');
   await check();return receipt;
  };
  const publish=async(receipt,phase)=>{
   // Commit is deliberately adapter-owned: it must retain crash evidence,
   // verify the running writer, and allow traffic only after durable completion.
   // An uncertain commit is never automatically rolled back.
   await verify();
   requireTrue(await adapter.commitOperational(receipt,journal,phase,protection),'Operational commit not confirmed.');
   await check();
   const final=await adapter.readJournal();
   if(!same(journal,final)||final.phase!==phase||!advanced(journal,final))throw Error('Operational completion not durable.');
   if(await selected()!==receipt.digest)throw Error('Committed release selection changed.');
   await check();
   if(!sameRevision(final,await adapter.readJournal()))throw Error('Operational completion evidence changed.');
   await check();
   return {status:phase,digest:receipt.digest};
  };
  const incident=async()=>{
   // If protection was lost, do not mutate even the journal; the existing
   // durable nonterminal marker must block ordinary startup.
   try{await check();if(!terminal.has(journal.phase))await record('manual-recovery-required');}catch{}
  };
  if(terminal.has(journal.phase))throw Error('Completed transaction must use normal verified startup.');
  if(journal.phase==='manual-recovery-required'||journal.phase==='committing')throw Error('Uncertain commit or incident requires authenticated review.');
  if(!recover&&journal.phase!=='prepared')throw Error('Interrupted update requires recovery.');
  if(recover&&journal.phase==='prepared'){
   if(recoverPrepared!==true)throw Error('Prepared update requires fresh installation approval or authenticated recovery.');
   if(await selected()!==journal.previous)throw Error('Prepared recovery pointer mismatch.');
  }
  await verify();
  if(!recover){
   if(await selected()!==journal.previous)throw Error('Prepared pointer mismatch.');
   await stop();
   await record('switching');
   let commitAttempted=false;
   try{
    await select(journal.candidate);await record('candidate-selected');
    const receipt=await start(journal.candidate);await record('candidate-ready');
    // Once committing is attempted, persistence may have succeeded even if
    // its acknowledgement fails. Never enter automatic rollback from here.
    commitAttempted=true;
    await record('committing');
    return await publish(receipt,'completed');
   }catch(error){
    if(commitAttempted||journal.phase==='committing'){await incident();throw error;}
    // A failed candidate must be stopped and independently verified before
    // any pointer reversal. No automatic database restore is permitted.
   }
  }
  try{
   // The failed process may have already exited. A trusted adapter can
   // recover its writer only under the original continuously held gate.
   // Full protection is mandatory again before reading or changing evidence.
   if(typeof adapter.prepareRollback==='function'){
    if(protection.signal?.aborted)throw Error('Update protection lost.');
    requireTrue(await adapter.prepareRollback(journal,protection),'Failed candidate recovery unconfirmed.');
    await check();
   }
   await verify();await stop();
   await record('rollback-required');
   await select(journal.previous);await record('previous-selected');
   const receipt=await start(journal.previous);await record('previous-ready');
   await record('committing');
   return await publish(receipt,'rolled-back');
  }catch(error){await incident();throw error;}
 });
}
