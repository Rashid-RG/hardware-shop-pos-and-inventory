// Guided preparation only: retain a verified copy, test in an isolated
// cluster and review current local records. Never switch or start live data.
import {recoveryMembers} from './cloud-recovery-download.mjs';
const idOk=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export async function prepareGuidedCloudRecovery({stem,stillAllowed,download,testCopy,readReceipt,observeTarget,describeReview,assertCurrent=async()=>true}){
 recoveryMembers(stem);
 if(![stillAllowed,download,testCopy,readReceipt,observeTarget,describeReview,assertCurrent].every(x=>typeof x==='function'))throw Error('Bound guided recovery required.');
 const check=async()=>{if(stillAllowed()!==true||await assertCurrent()!==true||stillAllowed()!==true)throw Error('Recovery protection changed.');};
 let copy=null,drill=null,phase='download';
 const result=(state,extra={})=>({state,copy,drill,operationalRecoveryAuthorized:false,...extra});
 try{
  await check();
  const downloaded=await download(stem);
  if(downloaded?.stem!==stem||!idOk(downloaded.id)||downloaded.restored!==false||typeof downloaded.verifiedAt!=='string'||!Number.isFinite(Date.parse(downloaded.verifiedAt)))throw Error('Invalid downloaded copy.');
  copy={stem,id:downloaded.id,verifiedAt:downloaded.verifiedAt};
  await check();phase='isolated-test';
  const tested=await testCopy(copy);
  if(tested?.success!==true||tested.operationalRecoveryAuthorized!==false||tested.isolation!=='separate-postgres-instance'||!idOk(tested.drillId))throw Error('Invalid isolated recovery result.');
  drill=tested;
  await check();phase='review';
  // Re-open the durable receipt rather than using the returned summary
  // alone. This revalidates each downloaded archive member.
  const receipt=await readReceipt(copy,drill.drillId);
  if(receipt?.copyId!==copy.id||receipt.stem!==stem||receipt.drillId!==drill.drillId||receipt.restoreTestPassed!==true||receipt.operationalRecoveryAuthorized!==false)throw Error('Retained evidence differs.');
  await check();const counts=await observeTarget();await check();
  const review=describeReview(receipt,counts);
  if(review?.drillId!==drill.drillId||review.operationalRecoveryAuthorized!==false||typeof review.handoffEvidenceReady!=='boolean')throw Error('Invalid recovery review.');
  await check();
  return result('review-complete',{review:{...review,copyId:receipt.copyId,stem:receipt.stem}});
 }catch{
  // Retained copies and drill receipts can be selected in the existing
  // recovery interface after an interruption; never delete or substitute.
  return result('incomplete',{failedStage:phase});
 }
}
