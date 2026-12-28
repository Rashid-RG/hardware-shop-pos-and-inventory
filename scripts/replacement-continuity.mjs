// Coordinator for a replacement host. The host owns the single-use authorization,
// protected selection journal and upload guard. No browser or public HTTP entry.
// Wired only to the isolated drill until native Windows acceptance.
import {isDeepStrictEqual} from 'node:util';
import {managedArchiveCaptureTime,nextDailyCapture} from './installed-cloud-backup-policy.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const positive=x=>typeof x==='string'&&/^[1-9]\d{0,20}$/.test(x);
const required=ok=>{if(!ok)throw Error('Replacement evidence changed. Keep the protected recovery journal for review.');};
export async function continueReplacement(host,signal){
 signal.throwIfAborted();
 const review=structuredClone(await host.reviewedCandidate());
 required(uuid(review?.recoveryId)&&hash(review.sourceHash)&&review.selectionApproved===true&&
  typeof review.dailyEnabled==='boolean'&&typeof review.backupApproved==='boolean'&&
  review.database?.database==='hardware_pos_ars'&&positive(review.database.system_identifier)&&positive(review.database.database_oid)&&
  typeof review.driveAccountId==='string'&&review.driveAccountId.trim().length>0&&uuid(review.ownerRevision));
 const copy=()=>structuredClone(review);
 const assertCurrent=async()=>{
  signal.throwIfAborted();
  required(isDeepStrictEqual(await host.reviewedCandidate(),review));
  signal.throwIfAborted();
 };
 await assertCurrent();
 // A claim must survive an interrupted process. Never infer completion or
 // retry a previous claim when the protected host reports an ambiguous outcome.
 required(await host.claimOnce(copy(),signal)===true);
 await assertCurrent();
 const selected=structuredClone(await host.selectAndRestart(copy(),signal));
 required(selected?.status==='operational'&&selected.selection==='candidate'&&selected.operationalReady===true&&
  selected.protectedReadinessVerified===true&&selected.recoveryId===review.recoveryId&&
  isDeepStrictEqual(selected.database,review.database)&&Number.isSafeInteger(selected.processId)&&selected.processId>0);
 const verify=async upload=>{
  await assertCurrent();
  const current=await host.observeOperational(copy(),signal);
  required(current?.writerHealthy===true&&current.recoveryId===review.recoveryId&&current.processId===selected.processId&&
   current.ownerRevision===review.ownerRevision&&isDeepStrictEqual(current.database,review.database)&&
   current.billingReady===true&&current.rollbackRetained===true);
  if(upload)required(current.driveAccountId===review.driveAccountId&&current.recoveryOnly===false&&
    current.uploadAuthorized===true&&current.dailyEnabled===true);
  signal.throwIfAborted();
  return current;
 };
 const ready=await verify(false);
 if(!review.dailyEnabled||!review.backupApproved){
  required(ready.dailyEnabled===false||ready.recoveryOnly===true);
  return {billingReady:true,backup:'held'};
 }
 const before=await verify(true);
 required(before.capacityAllowed===true);
 const started=Date.now();
 // The host must also enforce the normal writer and connection checks while
 // capturing and transferring. Never reuse the original archive as new proof.
 const receipt=structuredClone(await host.freshArchive(copy(),signal));
 await verify(true);
 const captured=managedArchiveCaptureTime(receipt?.archive);
 required(receipt?.phase==='verified'&&receipt.recoveryId===review.recoveryId&&
  isDeepStrictEqual(receipt.database,review.database)&&receipt.driveAccountId===review.driveAccountId&&
  receipt.ownerRevision===review.ownerRevision&&hash(receipt.localHash)&&receipt.localHash!==review.sourceHash&&
  receipt.remoteHash===receipt.localHash&&receipt.priorCopyVerified===true&&captured!==null&&captured>=started&&
  receipt.archive!==review.sourceArchive&&typeof receipt.verifiedAt==='string'&&Date.parse(receipt.verifiedAt)>=captured);
 const next=nextDailyCapture(receipt);
 required(next!==null&&Date.parse(next)>Date.now());
 required(await host.confirmScheduled(copy(),structuredClone(receipt),next,signal)===true);
 await verify(true);
 return {billingReady:true,backup:'verified',next};
}
