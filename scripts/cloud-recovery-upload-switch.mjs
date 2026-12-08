// Internal reversible upload-directory selection. No CLI or startup grant.
// The native caller must own the launcher mutex, durable recovery hold and
// database protection, and exclude application access throughout both moves.
import {lstat,realpath,rename} from 'node:fs/promises';
import {join,dirname,basename,resolve,isAbsolute} from 'node:path';
import {fingerprintRecoveryUploads,compareRecoveryUploads,validRecoveryUploads} from './uninstall-table-fingerprints.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const matched=(a,b)=>a!==null&&compareRecoveryUploads(b,a)==='matched';
export async function observeCloudRecoveryUploads(options){
 return boundCloudRecoveryUploads({...options,observeOnly:true});
}
export async function switchCloudRecoveryUploads(options){
 return boundCloudRecoveryUploads({...options,observeOnly:false});
}
async function boundCloudRecoveryUploads({state,runtime,destination,receipt,signal,assertProtected,direction,observeOnly}={}){
 if(![state,runtime,destination].every(p=>typeof p==='string'&&isAbsolute(p)&&same(resolve(p),p))||!same(runtime,join(state,'runtime'))||!same(dirname(destination),join(state,'cloud-recovery-rollback'))||!uuid(basename(destination))||!signal||typeof assertProtected!=='function'||(!observeOnly&&!['candidate','previous'].includes(direction)))throw Error('Bound permanent recovery upload switch required.');
 const original=receipt?.originalUploads,recovered=receipt?.stagedUploads?.inventory;
 if(receipt?.kind!=='cloud-recovery-protected-rollback-observation'||receipt.sharedProtectionScopeObserved!==true||receipt.operationalRecoveryAuthorized!==false||receipt.finalRollbackBackupVerified!==false||receipt.continuousExclusionVerified!==false||receipt.stagedUploads?.stagedFilesMatched!==true||receipt.stagedUploads.operationalUploadsChanged!==false||!validRecoveryUploads(original)||!validRecoveryUploads(recovered))throw Error('Verified upload pair required.');
 const live=join(runtime,'uploads'),staged=join(destination,'candidate-uploads'),retained=join(destination,'previous-uploads');
 const check=async()=>{
  signal.throwIfAborted();
  if(await assertProtected()!==true)throw Error('Recovery protection unavailable.');
  signal.throwIfAborted();
  for(const p of [state,runtime,dirname(destination),destination]){
   const st=await lstat(p);
   if(!st.isDirectory()||st.isSymbolicLink()||!same(await realpath(p),p))throw Error('Recovery storage identity changed.');
  }
 };
 const inspect=async p=>{
  try{
   const st=await lstat(p);
   if(!st.isDirectory()||st.isSymbolicLink()||!same(await realpath(p),p))throw Error('Unsafe recovery upload directory.');
  }catch(e){if(e.code==='ENOENT')return null;throw e;}
  return fingerprintRecoveryUploads(p,{signal});
 };
 const identical=compareRecoveryUploads(original,recovered)==='matched';
 const observe=async()=>{
  await check();
  const a=await inspect(live),b=await inspect(staged),c=await inspect(retained);
  await check();
  if(matched(a,original)&&matched(b,recovered)&&c===null)return identical?'unchanged':'previous';
  if(identical)throw Error('Unexpected identical-upload inventory.');
  if(a===null&&matched(b,recovered)&&matched(c,original))return 'between';
  if(matched(a,recovered)&&b===null&&matched(c,original))return 'candidate';
  throw Error('Recovery upload inventory differs from bound original and candidate.');
 };
 const result=selection=>Object.freeze({selection,originalPreserved:true,operationalRecoveryAuthorized:false,startupAllowed:false});
 let current=await observe();
 if(observeOnly)return result(current);
 if(current==='unchanged'||current===direction)return result(current);
 // Moves are reversible. On interruption the next protected invocation can
 // identify the exact between-state. Do not guess if any directory differs.
 if(current!=='between'){
  await check();
  await rename(live,direction==='candidate'?retained:staged);
  current=await observe();
  if(current!=='between')throw Error('Unexpected first recovery directory move.');
 }
 await check();
 await rename(direction==='candidate'?staged:retained,live);
 if(await observe()!==direction)throw Error('Recovery upload selection not verified.');
 return result(direction);
}
