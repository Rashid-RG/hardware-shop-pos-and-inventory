// Shared protected transaction entry for trusted installed-platform adapters.
// The platform must own its actual mutex, establish an independently verifiable
// durable maintenance hold, and supply authenticated process operations.
// No platform launcher is authorized by this module; it cannot clear a hold.
import {readdir} from 'node:fs/promises';
import {openInstalledUpdateJournal} from './installed-update-journal.mjs';
import {withInstalledUpdateProtection} from './installed-update-protection.mjs';
import {coordinateInstalledUpdate} from './installed-update-coordinator.mjs';
const intentKeys=['id','previous','candidate'];
const keys=[...intentKeys,'backup'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validIntent=x=>x?.schema===1&&typeof x.id==='string'&&/^[a-f0-9]{32}$/.test(x.id)&&[x.previous,x.candidate].every(hex)&&x.previous!==x.candidate;
const validDatabase=(client,expected)=>typeof client?.connect==='function'&&typeof client?.end==='function'&&typeof client?.release!=='function'&&typeof client?.query==='function'&&typeof client?.on==='function'&&typeof client?.off==='function'&&['hardware_pos','hardware_pos_ars','hardware_pos_ci'].includes(expected?.database)&&typeof expected.databaseOid==='string'&&/^\d{1,10}$/.test(expected.databaseOid)&&typeof expected.systemIdentifier==='string'&&/^\d{1,20}$/.test(expected.systemIdentifier);
const recoveryPhases=new Set(['prepared','switching','candidate-selected','candidate-ready','rollback-required','previous-selected','previous-ready']);
const requireTrue=(x,msg)=>{if(x!==true)throw Error(msg);};
export async function runProtectedInstalledUpdate({client,expected,archivePath,binding,platform,confirmation,recover=false,prepare=false,recoverPrepared=false,resumePreparation=false}={}){
 if(confirmation!=='INSTALL VERIFIED UPDATE'||!validIntent(binding)||(prepare?binding.backup!==undefined:!hex(binding.backup))||typeof archivePath!=='string'||!archivePath||typeof recover!=='boolean'||typeof prepare!=='boolean'||(recover&&prepare)||typeof recoverPrepared!=='boolean'||(recoverPrepared&&!recover)||typeof resumePreparation!=='boolean'||(resumePreparation&&(!prepare||recover)))throw Error('Explicit bound update transaction authorization required.');
 const methods=['withMutex','assertMutex','assertMaintenanceHold','quiesceExisting','authenticateChild','verifyChildStopped','verifyBackup','verifyReleases','selectedDigest','stopAndVerify','selectRelease','startProtected','verifyReadiness','verifyCommitReadiness','stopProtectedChild','stopFailedChild'];
 if(!platform||!methods.every(k=>typeof platform[k]==='function'))throw Error('Trusted installed update platform adapter required.');
 if(prepare&&typeof platform.createFinalBackup!=='function')throw Error('Protected final backup creator required.');
 const intent=Object.freeze({schema:1,...Object.fromEntries(intentKeys.map(k=>[k,binding[k]]))});
 let fixed=prepare?undefined:Object.freeze({...intent,backup:binding.backup});
 let entered=false;
 let result;
 await platform.withMutex(async()=>{
  if(entered)throw Error('Update transaction mutex scope reused.');
  entered=true;
  const hold=async()=>{
   requireTrue(await platform.assertMutex(),'Platform update mutex unavailable.');
   requireTrue(await platform.assertMaintenanceHold(intent),'Bound durable maintenance hold unavailable.');
   requireTrue(await platform.assertMutex(),'Platform update mutex unavailable.');
   return true;
  };
  let scope;
  const guard=async()=>{
   await hold();
   if(scope)requireTrue(await scope.assertActive(),'Database update protection unavailable.');
   return true;
  };
  await guard();
  const store=await openInstalledUpdateJournal(archivePath,guard);
  const assertBinding=j=>{
   if(j?.schema!==1||!keys.every(k=>j[k]===fixed[k]))throw Error('Update archive binding mismatch.');
   return j;
  };
  let initial;
  if(prepare){
   if((await readdir(archivePath)).length!==0)throw Error('Fresh update archive must be empty.');
  }else{
   initial=assertBinding(await store.readJournal());
   if(recover?(!recoveryPhases.has(initial.phase)||(initial.phase==='prepared'&&!recoverPrepared)):initial.phase!=='prepared')throw Error('Update journal requires authenticated review or fresh approval.');
  }
  if(!validDatabase(client,expected))throw Error('Bound dedicated database connection required before shutdown.');
  // Do not stop an application on an unrecognized/terminal recovery request.
  // The old writer must drain before the coordinator can acquire its leases.
  // The platform hold blocks ordinary replacement startup during this handoff.
  await guard();
  requireTrue(await platform.quiesceExisting(intent),'Existing application shutdown unconfirmed.');
  await guard();
  result=await withInstalledUpdateProtection(client,expected,{
   assertMaintenanceHold:hold,
   authenticateChild:b=>platform.authenticateChild(b,fixed),
   verifyChildStopped:c=>platform.verifyChildStopped(c,fixed),
   work:async protection=>{
    scope=protection;
    await guard();
    // Verify compatible releases before spending time on the stopped backup.
    requireTrue(await platform.verifyReleases(fixed??intent,scope),'Release identity or compatibility mismatch.');
    if(prepare){
     const backup=await platform.createFinalBackup(intent,scope);
     await guard();
     if(backup?.verified!==true||backup.quiesced!==true||!hex(backup.digest))throw Error('Verified final stopped-database backup required.');
     fixed=Object.freeze({...intent,backup:backup.digest});
    }
    requireTrue(await platform.verifyBackup(fixed,scope),'Verified recovery backup required.');
    await guard();
    // Installed orchestration requires a compatibility rehearsal bound to
    // the exact final backup. Keep the journal empty on rehearsal failure.
    if(typeof platform.verifyFinalCompatibility==='function'){
     requireTrue(await platform.verifyFinalCompatibility(fixed,scope),'Final backup compatibility rehearsal failed.');
     await guard();
    }
    if(prepare)await store.initialize(fixed,'PREPARE VERIFIED UPDATE JOURNAL');
    else{
     const current=assertBinding(await store.readJournal());
     if(current.revision!==initial.revision||current.sequence!==initial.sequence)throw Error('Update journal changed during shutdown.');
    }
    let restartProof;
    const adapter={
     withProtection:work=>work(scope),
     readJournal:async()=>assertBinding(await store.readJournal()),
     appendJournal:(a,b)=>store.appendJournal(a,b),
     verifyBackup:j=>platform.verifyBackup(j,scope),
     verifyReleases:j=>platform.verifyReleases(j,scope),
     selectedDigest:()=>platform.selectedDigest(fixed,scope),
     async prepareRollback(j){
      // Keep the original gate; a failed candidate is not proof that its
      // transactions are drained. The scope independently checks stopped
      // identity and reacquires writer/fence before any journal mutation.
      await hold();
      await scope.recoverFailedCandidate(child=>platform.stopFailedChild(child,j));
      await guard();return true;
     },
     stopAndVerify:()=>platform.stopAndVerify(fixed,scope),
     selectRelease:(from,to,j)=>platform.selectRelease(from,to,j,scope),
     startProtected:(target,j)=>platform.startProtected(target,j,scope),
     verifyReadiness:(receipt,j)=>platform.verifyReadiness(receipt,j,scope),
     async commitOperational(receipt,before,phase){
      // The shared engine, not a platform callback, owns terminal persistence
      // and the independently authenticated writer verification. No platform
      // can report successful completion just by returning true.
      await guard();
      const target=phase==='completed'?fixed.candidate:phase==='rolled-back'?fixed.previous:null;
      if(!target||receipt.digest!==target||before.phase!=='committing')throw Error('Protected commit target mismatch.');
      requireTrue(await platform.verifyReadiness(receipt,before,scope),'Protected commit readiness unavailable.');
      requireTrue(await store.appendJournal(before,{...before,phase}),'Durable terminal journal required.');
      const terminal=assertBinding(await store.readJournal());
      const proof=await scope.verifyChildCommit({before,terminal,
       readJournal:async readGuard=>(await openInstalledUpdateJournal(archivePath,readGuard)).readJournal(),
       selectedDigest:()=>platform.selectedDigest(fixed,scope),
       verifyReadiness:async child=>child.processPid===receipt.pid&&child.digest===target&&await platform.verifyCommitReadiness(child,receipt,terminal)===true
      });
      if(proof.activationAllowed!==false||proof.digest!==target||proof.processPid!==receipt.pid||proof.revision!==terminal.revision||proof.id!==fixed.id)throw Error('Protected commit proof mismatch.');
      // Cold restart boundary: first stop the protected process without
      // releasing the coordinator gate, then reacquire writer and fence.
      // Platform callback only stops the exact authenticated child; it must
      // not reclaim the lease or remove the maintenance hold itself.
      await guard();
      requireTrue(await platform.stopProtectedChild(receipt,terminal),'Protected child shutdown unconfirmed.');
      await scope.reclaimAfterStop();
      await guard();
      const current=assertBinding(await store.readJournal());
      if(current.revision!==terminal.revision||current.sequence!==terminal.sequence||await platform.selectedDigest(fixed,scope)!==target)throw Error('Terminal state changed before protected restart boundary.');
      await guard();restartProof=proof;
      return true;
     }
    };
    const coordinated=await coordinateInstalledUpdate(adapter,{confirmation,recover:recover||resumePreparation,recoverPrepared:recoverPrepared||resumePreparation});
    if(typeof platform.retainRestartAuthorization==='function'){
     await guard();const terminal=assertBinding(await store.readJournal());
     if(!restartProof||terminal.revision!==restartProof.revision||coordinated.digest!==restartProof.digest)throw Error('Authenticated restart boundary missing.');
     requireTrue(await platform.retainRestartAuthorization(terminal,restartProof,scope),'Durable restart authorization unavailable.');
     await guard();
    }
    return coordinated;
   }
  });
 });
 if(!entered||!result)throw Error('Protected transaction did not complete.');
 // The protection engine still requires the protected child to be stopped and
 // the writer reclaimed at scope closure. Never present this as live activation.
 return Object.freeze({...result,activationAllowed:false});
}
