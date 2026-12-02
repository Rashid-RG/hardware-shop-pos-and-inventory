// The private native repair executor separates table-fenced directory moves
// from authenticated child startup. The original PostgreSQL transition gate
// remains held by withInstalledUpdateProtection throughout both phases.
// No maintenance closure or business startup is authorized here.
import {switchRepairBuild} from './windows-repair-build-switch.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const methods=['startRepairProtected','verifyRepairReadiness','stopRepairProtected','stopFailedRepairChild','noProtectedChild'];
export function assertRepairReadinessAdapter(native){
 if(!native||!methods.every(key=>typeof native[key]==='function')||typeof native.authenticateChild!=='function'||typeof native.verifyChildStopped!=='function')throw Error('Complete native repair execution adapter required.');
}
export async function executeRepairHandoffTransition({binding,recover,scope,native,withTableFence,assertStopped,onVerified=async()=>true}={}){
 assertRepairReadinessAdapter(native);
 if(typeof recover!=='boolean'||!hex(binding?.previousDigest)||!hex(binding.candidateDigest)||binding.previousDigest===binding.candidateDigest||typeof withTableFence!=='function'||typeof assertStopped!=='function'||typeof onVerified!=='function'||!scope?.signal||!['assertActive','recoverFailedCandidate','reclaimAfterStop'].every(k=>typeof scope[k]==='function'))throw Error('Bound protected repair handoff required.');
 const check=async()=>{
  if(scope.signal.aborted||await scope.assertActive()!==true||scope.signal.aborted)throw Error('Repair handoff protection lost.');
 };
 const stopped=async()=>{
  await check();
  if(await native.noProtectedChild()!==true||await assertStopped()!==true)throw Error('Repair child exit or managed shutdown unconfirmed.');
  await check();
  return true;
 };
 const select=async direction=>{
  await stopped();
  const result=await withTableFence(async fence=>switchRepairBuild({...binding,direction,assertProtected:async()=>{
   await stopped();
   await fence.assertActive();
   return true;
  }}));
  await stopped();
  return result;
 };
 const verify=async target=>{
  await stopped();
  // Native transport must persist the attempt and spawn identity, prove the
  // exact child session, transfer writer ownership, and block business traffic.
  // There are no SHARE table locks held here: the handoff gate is still held.
  const proof=await native.startRepairProtected(target,binding,scope);
  if(proof?.digest!==target||!Number.isSafeInteger(proof.pid)||proof.pid<1||proof.businessTrafficAllowed!==false)throw Error('Protected repair readiness proof mismatch.');
  await check();
  if(await native.verifyRepairReadiness(proof,binding,scope)!==true)throw Error('Protected repair readiness unconfirmed.');
  await check();
  if(await native.stopRepairProtected(proof,binding)!==true)throw Error('Protected repair child shutdown unconfirmed.');
  // Reclaim independently verifies the authenticated child actually exited
  // and reacquires BOTH coordinator writer and exclusive transaction fence.
  await scope.reclaimAfterStop();
  await stopped();
  return proof;
 };
 const recoverChild=async()=>{
  if(scope.signal.aborted)throw Error('Repair handoff protection lost; retained evidence requires review.');
  await scope.recoverFailedCandidate(child=>native.stopFailedRepairChild(child,binding));
  await stopped();
 };
 let candidateProof;
 if(!recover){
  try{
   if(await select('activate')!=='candidate')throw Error('Candidate selection mismatch.');
   candidateProof=await verify(binding.candidateDigest);
  }catch(error){
   // A transport failure can only enter rollback after authenticated stop
   // and writer reclaim; any uncertain exit or lost gate leaves the hold.
   await recoverChild();
  }
  // A failed completion write is not a failed startup. Never silently
  // reverse an already verified selection when persistence is uncertain.
  if(candidateProof){
   if(await onVerified('candidate-verified',candidateProof)!==true)throw Error('Durable repair completion unavailable.');
   await stopped();
   return 'candidate-verified';
  }
 }
 if(await select('rollback')!=='previous')throw Error('Previous selection mismatch.');
 let previousProof;
 try{previousProof=await verify(binding.previousDigest);}
 catch(error){await recoverChild();throw error;}
 if(await onVerified('previous-verified',previousProof)!==true)throw Error('Durable repair completion unavailable.');
 await stopped();
 return 'previous-verified';
}
