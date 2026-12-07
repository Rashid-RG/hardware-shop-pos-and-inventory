// One-shot preparation only. Never clear incidents, restore live data, start
// business traffic or substitute an idle observation for accounting evidence.
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function bound(i){return i?.state==='reconciliation-required'&&hex(i.incidentDigest)&&Number.isSafeInteger(i.pid)&&i.pid>0;}
function blockedAt(stage){return {schema:1,state:'idle-preparation-blocked',stage,...blocked};}
export async function prepareIdleRecovery({inspect,observe,verifyDrain,review,requireReplacement=false}){
 let stage='incident';
 try{
  const observed=await inspect();
  if(!bound(observed))return blockedAt(stage);
  const initial=Object.freeze({state:observed.state,pid:observed.pid,incidentDigest:observed.incidentDigest});
  const same=async()=>{const current=await inspect();return bound(current)&&current.pid===initial.pid&&current.incidentDigest===initial.incidentDigest;};
  stage='idle-evidence';
  const activity=await observe();
  if(activity?.activity!=='idle-observed'||activity.startupAllowed!==false||activity.recoveryAllowed!==false||!await same())return blockedAt(stage);
  stage='protected-drain';
  const drained=await verifyDrain(initial);
  if(drained?.state!=='retained-drain-verified'||drained.incidentDigest!==initial.incidentDigest||drained.pid!==initial.pid||drained.startupAllowed!==false||drained.recoveryAllowed!==false||drained.operationalReady!==false||!await same())return blockedAt(stage);
  stage='replacement-writer-review';
  const result=await review();
  // The protected review acquires the dedicated writer, handoff and transaction
  // fence, locks public tables, verifies identity and reconstructs normalized
  // state without publishing it. It closes the review client on completion.
  if(result?.schema!==1||result.state!=='protected-idle-observation'||result.incidentDigest!==initial.incidentDigest||result.databaseIdentityMatched!==true||result.drainedSessionMatched!==true||result.exclusiveReviewCompleted!==true||result.baselineRetained!==true||!hex(result.baselineDigest)||!Number.isSafeInteger(result.tableCount)||result.tableCount<1||result.hydrationRehearsalMatched!==true||result.hydrationQueryCount!==18||!hex(result.hydrationReceiptDigest)||Object.keys(blocked).some(k=>result[k]!==false)||!await same())return blockedAt(stage);
  if(requireReplacement&&(result.replacementWriterVerified!==true||!hex(result.replacementReceiptDigest)||result.handoffRehearsed!==true||!hex(result.handoffReceiptDigest)))return blockedAt(stage);
  return {schema:1,state:'idle-preparation-verified',incidentDigest:initial.incidentDigest,tableCount:result.tableCount,baselineDigest:result.baselineDigest,hydrationReceiptDigest:result.hydrationReceiptDigest,automaticReplayAllowed:false,...(requireReplacement?{replacementWriterVerified:true,replacementReceiptDigest:result.replacementReceiptDigest,handoffRehearsed:true,handoffReceiptDigest:result.handoffReceiptDigest}:{}),...blocked};
 }catch{return blockedAt(stage);}
}
