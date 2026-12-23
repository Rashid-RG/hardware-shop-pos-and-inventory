// Read-only discovery after a verified account reconnect. Directory names
// are hints only; no download, restore, backup writes or operational grant.
import {describeRecoverySets, recoveryMembers} from './cloud-recovery-download.mjs';

/**
 * @typedef {'authorization-changed'|'review-required'|'no-backups'|'candidate-found'|'discovery-unavailable'} RecoveryDiscoveryState
 * @typedef {{stem:string,capturedAt:string|null,includesUploads:boolean,verification:'not-tested'}} RecoveryCandidate
 * @typedef {{state:RecoveryDiscoveryState,operationalRecoveryAuthorized:false,count?:number,reason?:string,candidate?:Readonly<RecoveryCandidate>}} RecoveryDiscoveryResult
 */

/**
 * Missing callbacks are rejected by the runtime guard; listing data is
 * deliberately unknown until its shape and every archive name are validated.
 * @param {{listSets?:()=>unknown,assertCurrent?:()=>boolean|Promise<boolean>,now?:()=>number}} [options]
 * @returns {Promise<Readonly<RecoveryDiscoveryResult>>}
 */
export async function discoverAccountRecoveryBackups({listSets,assertCurrent,now=Date.now}={}){
 if(![listSets,assertCurrent,now].every(f=>typeof f==='function'))throw Error('Bound account recovery discovery required.');
 /**
  * @param {RecoveryDiscoveryState} state
  * @param {Omit<RecoveryDiscoveryResult,'state'|'operationalRecoveryAuthorized'>} [extra]
  * @returns {Readonly<RecoveryDiscoveryResult>}
  */
 const result=(state,extra={})=>Object.freeze({state,operationalRecoveryAuthorized:false,...extra});
 try{
  if(await assertCurrent()!==true)return result('authorization-changed');
  const sets=await listSets();
  if(await assertCurrent()!==true)return result('authorization-changed');
  if(!Array.isArray(sets)||sets.length>10000)return result('review-required');
  // Array.some skips missing slots. A partial listing must never silently
  // nominate an older backup. Use the same validated names for ordering.
  const names=[];
  for(let i=0;i<sets.length;i++){
   if(!Object.hasOwn(sets,i))return result('review-required');
   const stem=sets[i];
   try{recoveryMembers(stem);}catch{return result('review-required');}
   names.push(stem);
  }
  const observed=now();
  if(!Number.isFinite(observed))return result('review-required');
  const {entries,latest}=describeRecoverySets(names,observed);
  if(!entries.length)return result('no-backups');
  // Unknown dates and ties cannot be safely ordered. Never silently choose an
  // older full archive when the newest archive lacks uploads or a manifest.
  if(!latest||entries.some(entry=>entry.capturedAt===null))return result('review-required',{count:entries.length,reason:'capture-order-unconfirmed'});
  if(!latest.includesUploads||!latest.stem.includes('-v2-'))return result('review-required',{count:entries.length,reason:'newest-copy-incomplete'});
  if(await assertCurrent()!==true)return result('authorization-changed');
  return result('candidate-found',{count:entries.length,candidate:Object.freeze({...latest,verification:'not-tested'})});
 }catch{return result('discovery-unavailable');}
}
