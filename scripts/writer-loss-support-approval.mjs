// Single-administrator support request and independent signed response format.
// No live closure, account creation, password reset or startup authority.
import {createHash,createPublicKey,verify,constants,randomUUID} from 'node:crypto';
import {supportRecoveryPublicKey,supportRecoveryKeyFingerprint} from './writer-loss-support-trust.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false};
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const dbOk=d=>d?.database==='hardware_pos_ars'&&typeof d.systemIdentifier==='string'&&/^\d{1,20}$/.test(d.systemIdentifier)&&typeof d.databaseOid==='string'&&/^\d{1,10}$/.test(d.databaseOid);
export function makeSupportRequest({incidentDigest,evidenceDigest,archiveSha256,backupInventoryDigest,releaseDigest,database,operator}){
 if(![incidentDigest,evidenceDigest,archiveSha256,backupInventoryDigest,releaseDigest].every(hex)||!dbOk(database)||typeof operator?.id!=='string'||!operator.id||operator.id.length>254||!hex(operator.revisionDigest))throw Error('Verified support request inputs required.');
 return Object.freeze({schema:2,kind:'rs-nextward-recovery-request',requestId:randomUUID(),incidentDigest,evidenceDigest,archiveSha256,backupInventoryDigest,releaseDigest,database:Object.freeze({database:database.database,systemIdentifier:database.systemIdentifier,databaseOid:database.databaseOid}),operatorIdDigest:hash(operator.id),operatorRevisionDigest:hash(operator.revisionDigest),createdAt:new Date().toISOString(),...blocked});
}
function canonicalRequest(r){
 if(r?.schema!==2||r.kind!=='rs-nextward-recovery-request'||!uuid(r.requestId)||![r.incidentDigest,r.evidenceDigest,r.archiveSha256,r.backupInventoryDigest,r.releaseDigest,r.operatorIdDigest,r.operatorRevisionDigest].every(hex)||!dbOk(r.database)||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt))||Object.keys(blocked).some(k=>r[k]!==false))throw Error('Invalid support request.');
 return JSON.stringify([r.schema,r.kind,r.requestId,r.incidentDigest,r.evidenceDigest,r.archiveSha256,r.backupInventoryDigest,r.releaseDigest,r.database.database,r.database.systemIdentifier,r.database.databaseOid,r.operatorIdDigest,r.operatorRevisionDigest,r.createdAt]);
}
export function supportRequestDigest(r){return hash(canonicalRequest(r));}
export function supportApprovalPayload(a){
 if(a?.schema!==1||a.kind!=='rs-nextward-recovery-review-approval'||!uuid(a.requestId)||!hex(a.requestDigest)||a.decision!=='approve-independent-review'||typeof a.reviewReference!=='string'||a.reviewReference.length<1||a.reviewReference.length>160||a.reviewReference!==a.reviewReference.trim()||/[\x00-\x1f\x7f]/.test(a.reviewReference)||typeof a.issuedAt!=='string'||typeof a.expiresAt!=='string'||!Number.isFinite(Date.parse(a.issuedAt))||!Number.isFinite(Date.parse(a.expiresAt)))throw Error('Invalid support approval.');
 return Buffer.from(JSON.stringify(['RS Nextward recovery approval v1',a.schema,a.kind,a.requestId,a.requestDigest,a.decision,a.reviewReference,a.issuedAt,a.expiresAt]),'utf8');
}
// Pure cryptographic check for controlled tooling and fixtures. The trusted
// application wrapper below never accepts a key from a response or caller.
export function verifySupportApproval(request,approval,publicKey,pinnedFingerprint,now=Date.now()){
 try{
  const payload=supportApprovalPayload(approval);
  if(!hex(pinnedFingerprint)||typeof approval.signature!=='string'||approval.signature.length>1024||! /^[A-Za-z0-9+/]+={0,2}$/.test(approval.signature)||approval.requestId!==request.requestId||approval.requestDigest!==supportRequestDigest(request)||!Number.isFinite(now))throw Error('Binding mismatch.');
  const issue=Date.parse(approval.issuedAt),expiry=Date.parse(approval.expiresAt),created=Date.parse(request.createdAt);
  if(issue<created||issue>now||expiry<=now||expiry<=issue||expiry-issue>24*60*60*1000)throw Error('Expired or invalid approval.');
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<3072||hash(key.export({type:'spki',format:'der'}))!==pinnedFingerprint)throw Error('Untrusted key.');
  const signature=Buffer.from(approval.signature,'base64');
  if(signature.toString('base64')!==approval.signature||signature.length!==Math.ceil(key.asymmetricKeyDetails.modulusLength/8)||!verify('sha256',payload,{key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},signature))throw Error('Invalid signature.');
  return {state:'support-signature-matched',requestDigest:approval.requestDigest,requestId:request.requestId,expiresAt:approval.expiresAt,...blocked};
 }catch{return {state:'support-approval-denied',...blocked};}
}
export function verifyConfiguredSupportApproval(request,approval){
 if(!supportRecoveryPublicKey||!hex(supportRecoveryKeyFingerprint))return {state:'support-trust-not-provisioned',...blocked};
 return verifySupportApproval(request,approval,supportRecoveryPublicKey,supportRecoveryKeyFingerprint);
}

// Verify a previously accepted signed review against the exact archived closure.
// Evaluate the signature at BOTH retained review and closure times: expiry
// cannot invalidate a legitimately completed closure midway through recovery,
// but a signature that was expired before closure never becomes acceptable.
// This historical check confers no new approval or startup permission.
export function matchesArchivedSupportReview(record,binding,decision,pem,pin,now=Date.now()){
 try{
  const r=record?.request,a=record?.response;
  if(binding?.reviewMode!=='signed-support'||!dbOk(binding.database)||record?.schema!==1||record.kind!=='signed-support-closure-review'||record.incidentDigest!==binding.incidentDigest||record.evidenceDigest!==binding.reconciliationDigest||Object.keys(blocked).some(k=>record[k]!==false)||decision?.schema!==1||decision.kind!=='writer-loss-closure-decision'||decision.liveRestorePerformed!==false||decision.operationalReady!==false)throw Error('Invalid archived signed review.');
  const d=decision.binding;
  if(!dbOk(d?.database)||['schema','reviewMode','incidentDigest','reviewDigest','reconciliationDigest','finalBackupDigest','releaseDigest'].some(k=>d[k]!==binding[k])||['database','systemIdentifier','databaseOid'].some(k=>d.database[k]!==binding.database[k])||decision.files?.['.ars-support-review.json']!==binding.reviewDigest)throw Error('Archived closure binding differs.');
  if(r?.incidentDigest!==binding.incidentDigest||r.evidenceDigest!==binding.reconciliationDigest||r.releaseDigest!==binding.releaseDigest||r.backupInventoryDigest!==binding.finalBackupDigest||!dbOk(r.database)||['database','systemIdentifier','databaseOid'].some(k=>r.database[k]!==binding.database[k]))throw Error('Archived request binding differs.');
  const reviewed=Date.parse(record.recordedAt),closed=Date.parse(decision.retainedAt);
  if(!Number.isFinite(now)||!Number.isFinite(reviewed)||!Number.isFinite(closed)||reviewed>closed||closed>now)throw Error('Archived approval times differ.');
  if(record.signatureReviewDigest!==hash(JSON.stringify([supportRequestDigest(r),a.signature])))throw Error('Archived review digest differs.');
  return [reviewed,closed].every(at=>verifySupportApproval(r,a,pem,pin,at).state==='support-signature-matched');
 }catch{return false;}
}
export function matchesConfiguredArchivedSupportReview(record,binding,decision){
 return !!supportRecoveryPublicKey&&hex(supportRecoveryKeyFingerprint)&&matchesArchivedSupportReview(record,binding,decision,supportRecoveryPublicKey,supportRecoveryKeyFingerprint);
}

export function supportBackupInventoryDigest(inventory){
 const entries=Object.entries(inventory??{}).sort(([a],[b])=>a<b?-1:a>b?1:0);
 if(![4,6].includes(entries.length)||entries.some(([n,d])=>!/^ars-[A-Za-z0-9_.-]+$/.test(n)||!hex(d)))throw Error('Complete backup inventory required.');
 return hash(JSON.stringify(entries));
}
export function supportRequestMatchesCurrent(request,{incident,evidence,backup,inventory,release,expected,operator}){
 try{
  canonicalRequest(request);
  return incident?.state==='reconciliation-required'&&request.incidentDigest===incident.incidentDigest&&evidence?.state==='evidence-matched'&&request.evidenceDigest===evidence.evidenceDigest&&backup?.state==='archive-integrity-matched'&&backup.uploadsIncluded===true&&backup.incidentDigest===incident.incidentDigest&&request.archiveSha256===backup.archiveSha256&&request.backupInventoryDigest===supportBackupInventoryDigest(inventory)&&request.releaseDigest===release?.digest&&dbOk(expected)&&['database','systemIdentifier','databaseOid'].every(k=>request.database[k]===expected[k])&&typeof operator?.id==='string'&&hex(operator.revisionDigest)&&request.operatorIdDigest===hash(operator.id)&&request.operatorRevisionDigest===hash(operator.revisionDigest);
 }catch{return false;}
}

// Separate signature domain: approval of selected interrupted-start evidence,
// not authority to replay initialization or clear any recovery marker.
const continuationBlocked={startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,fullSchemaVerified:false};
const continuationFields=['incidentDigest','coldStartDigest','attemptDigest','lastCheckpointDigest','releaseDigest','serverDigest','configurationDigest','databaseBindingDigest','backupInventoryDigest','tableSetDigest','catalogDigest','restoredCatalogDigest','sequenceDigest','uploadsDigest','schemaReceiptDigest','continuationPlanDigest'];
function continuationBinding(b){
 if(!b||!continuationFields.every(k=>hex(b[k]))||!dbOk(b.database)||!Number.isSafeInteger(b.recordedStages)||b.recordedStages<0||b.recordedStages>21||b.selectedChecksMatched!==true)throw Error('Complete matched continuation evidence required.');
 if(b.journalVersion!==2||!(b.pendingStage===null&&b.pendingIntentDigest===null||b.recordedStages<21&&b.pendingStage===b.recordedStages+1&&hex(b.pendingIntentDigest)))throw Error('Complete stage intent binding required.');
 return [ ...continuationFields.map(k=>b[k]),b.database.database,b.database.systemIdentifier,b.database.databaseOid,b.recordedStages,b.journalVersion,b.pendingStage,b.pendingIntentDigest,true ];
}
export function makeInterruptedContinuationRequest(binding){
 continuationBinding(binding);
 return Object.freeze({schema:1,kind:'rs-nextward-interrupted-continuation-request',requestId:randomUUID(),binding:Object.freeze({...Object.fromEntries(continuationFields.map(k=>[k,binding[k]])),database:Object.freeze({...binding.database}),recordedStages:binding.recordedStages,journalVersion:binding.journalVersion,pendingStage:binding.pendingStage,pendingIntentDigest:binding.pendingIntentDigest,selectedChecksMatched:true}),createdAt:new Date().toISOString(),...continuationBlocked});
}
export function interruptedContinuationRequestDigest(r){
 if(r?.schema!==1||r.kind!=='rs-nextward-interrupted-continuation-request'||!uuid(r.requestId)||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt))||Object.keys(continuationBlocked).some(k=>r[k]!==false))throw Error('Invalid continuation request.');
 return hash(JSON.stringify([r.schema,r.kind,r.requestId,continuationBinding(r.binding),r.createdAt]));
}
export function interruptedContinuationMatchesCurrent(request,binding){
 try{interruptedContinuationRequestDigest(request);return JSON.stringify(continuationBinding(request.binding))===JSON.stringify(continuationBinding(binding));}catch{return false;}
}
export function interruptedContinuationApprovalPayload(a){
 if(a?.schema!==1||a.kind!=='rs-nextward-interrupted-continuation-review'||!uuid(a.requestId)||!hex(a.requestDigest)||a.decision!=='approve-selected-evidence-review'||typeof a.reviewReference!=='string'||!a.reviewReference||a.reviewReference.length>160||a.reviewReference.trim()!==a.reviewReference||/[\x00-\x1f\x7f]/.test(a.reviewReference)||typeof a.issuedAt!=='string'||typeof a.expiresAt!=='string'||!Number.isFinite(Date.parse(a.issuedAt))||!Number.isFinite(Date.parse(a.expiresAt)))throw Error('Invalid continuation review.');
 return Buffer.from(JSON.stringify(['RS Nextward interrupted initialization review v1',a.schema,a.kind,a.requestId,a.requestDigest,a.decision,a.reviewReference,a.issuedAt,a.expiresAt]),'utf8');
}
export function verifyInterruptedContinuationApproval(request,approval,binding,publicKey,pinnedFingerprint,now=Date.now()){
 try{
  const payload=interruptedContinuationApprovalPayload(approval);
  if(!interruptedContinuationMatchesCurrent(request,binding)||approval.requestId!==request.requestId||approval.requestDigest!==interruptedContinuationRequestDigest(request)||!hex(pinnedFingerprint)||typeof approval.signature!=='string'||approval.signature.length>1024||! /^[A-Za-z0-9+/]+={0,2}$/.test(approval.signature)||!Number.isFinite(now))throw Error('Continuation binding differs.');
  const issue=Date.parse(approval.issuedAt),expiry=Date.parse(approval.expiresAt),created=Date.parse(request.createdAt);
  if(issue<created||issue>now||expiry<=now||expiry<=issue||expiry-issue>86400000)throw Error('Continuation approval expired.');
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<3072||hash(key.export({type:'spki',format:'der'}))!==pinnedFingerprint)throw Error('Untrusted continuation key.');
  const signature=Buffer.from(approval.signature,'base64');
  if(signature.toString('base64')!==approval.signature||signature.length!==Math.ceil(key.asymmetricKeyDetails.modulusLength/8)||!verify('sha256',payload,{key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},signature))throw Error('Invalid continuation signature.');
  return {state:'interrupted-review-signature-matched',requestId:request.requestId,requestDigest:approval.requestDigest,expiresAt:approval.expiresAt,...continuationBlocked};
 }catch{return {state:'interrupted-review-denied',...continuationBlocked};}
}
export function verifyConfiguredInterruptedContinuation(request,approval,binding){
 if(!supportRecoveryPublicKey||!hex(supportRecoveryKeyFingerprint))return {state:'support-trust-not-provisioned',...continuationBlocked};
 return verifyInterruptedContinuationApproval(request,approval,binding,supportRecoveryPublicKey,supportRecoveryKeyFingerprint);
}

// Only a verified selected-evidence review may be retained. This deterministic
// receipt contains the exact signed fields, not arbitrary imported properties.
export function makeInterruptedReviewReceipt(request,approval,binding,verified){
 if(verified?.state!=='interrupted-review-signature-matched'||verified.requestId!==request?.requestId||verified.requestDigest!==interruptedContinuationRequestDigest(request)||verified.expiresAt!==approval?.expiresAt||Object.keys(continuationBlocked).some(k=>verified[k]!==false)||!interruptedContinuationMatchesCurrent(request,binding)||approval.requestId!==request.requestId||approval.requestDigest!==verified.requestDigest)throw Error('Verified interrupted review required.');
 const payload=interruptedContinuationApprovalPayload(approval);
 if(typeof approval.signature!=='string'||! /^[A-Za-z0-9+/]+={0,2}$/.test(approval.signature))throw Error('Signed review evidence required.');
 const signedApproval=Object.fromEntries(['schema','kind','requestId','requestDigest','decision','reviewReference','issuedAt','expiresAt','signature'].map(k=>[k,approval[k]]));
 return {schema:1,kind:'rs-nextward-interrupted-review-receipt',requestId:request.requestId,requestDigest:verified.requestDigest,incidentDigest:binding.incidentDigest,coldStartDigest:binding.coldStartDigest,attemptDigest:binding.attemptDigest,approvalDigest:hash(JSON.stringify([payload.toString('base64'),approval.signature])),approval:signedApproval,...continuationBlocked};
}

// A second, purpose-specific signature. The earlier selected-evidence review
// is not an execution approval. Even this authorizes only a SELECT rehearsal.
export function interruptedHydrationApprovalPayload(a){
 if(a?.schema!==1||a.kind!=='rs-nextward-interrupted-hydration-approval'||!uuid(a.requestId)||!hex(a.requestDigest)||!hex(a.reviewReceiptDigest)||a.decision!=='approve-read-only-hydration-rehearsal'||typeof a.issuedAt!=='string'||typeof a.expiresAt!=='string'||!Number.isFinite(Date.parse(a.issuedAt))||!Number.isFinite(Date.parse(a.expiresAt)))throw Error('Invalid hydration rehearsal approval.');
 return Buffer.from(JSON.stringify(['RS Nextward interrupted hydration rehearsal v1',a.schema,a.kind,a.requestId,a.requestDigest,a.reviewReceiptDigest,a.decision,a.issuedAt,a.expiresAt]),'utf8');
}
export function verifyInterruptedHydrationApproval(request,approval,binding,reviewReceiptDigest,publicKey,pin,now=Date.now()){
 try{
  const payload=interruptedHydrationApprovalPayload(approval);
  if(!interruptedContinuationMatchesCurrent(request,binding)||approval.requestId!==request.requestId||approval.requestDigest!==interruptedContinuationRequestDigest(request)||!hex(reviewReceiptDigest)||approval.reviewReceiptDigest!==reviewReceiptDigest||!hex(pin)||typeof approval.signature!=='string'||approval.signature.length>1024||! /^[A-Za-z0-9+/]+={0,2}$/.test(approval.signature)||!Number.isFinite(now))throw Error('Hydration approval binding differs.');
  const issue=Date.parse(approval.issuedAt),expiry=Date.parse(approval.expiresAt);
  if(issue<Date.parse(request.createdAt)||issue>now||expiry<=now||expiry<=issue||expiry-issue>86400000)throw Error('Hydration approval expired.');
  const key=createPublicKey(publicKey),signature=Buffer.from(approval.signature,'base64');
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<3072||hash(key.export({type:'spki',format:'der'}))!==pin||signature.toString('base64')!==approval.signature||signature.length!==Math.ceil(key.asymmetricKeyDetails.modulusLength/8)||!verify('sha256',payload,{key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},signature))throw Error('Untrusted hydration approval.');
  return {state:'hydration-rehearsal-signature-matched',requestId:request.requestId,approvalDigest:hash(JSON.stringify([payload.toString('base64'),approval.signature])),...continuationBlocked};
 }catch{return {state:'hydration-rehearsal-denied',...continuationBlocked};}
}
export function verifyConfiguredInterruptedHydration(request,approval,binding,reviewReceiptDigest){
 if(!supportRecoveryPublicKey||!hex(supportRecoveryKeyFingerprint))return {state:'support-trust-not-provisioned',...continuationBlocked};
 return verifyInterruptedHydrationApproval(request,approval,binding,reviewReceiptDigest,supportRecoveryPublicKey,supportRecoveryKeyFingerprint);
}


// A separately signed preparation purpose, never authorization to launch a
// process, remove a hold, or reuse the previous attempt's process identity.
export function interruptedRestartPreparationPayload(a){
 if(a?.schema!==1||a.kind!=='rs-nextward-interrupted-restart-preparation'||!uuid(a.requestId)||!hex(a.requestDigest)||!hex(a.reviewReceiptDigest)||!hex(a.hydrationApprovalDigest)||!hex(a.hydrationReceiptDigest)||a.decision!=='prepare-read-only-restart-handoff'||typeof a.issuedAt!=='string'||typeof a.expiresAt!=='string'||!Number.isFinite(Date.parse(a.issuedAt))||!Number.isFinite(Date.parse(a.expiresAt)))throw Error('Invalid restart preparation approval.');
 return Buffer.from(JSON.stringify(['RS Nextward interrupted restart preparation v1',a.schema,a.kind,a.requestId,a.requestDigest,a.reviewReceiptDigest,a.hydrationApprovalDigest,a.hydrationReceiptDigest,a.decision,a.issuedAt,a.expiresAt]),'utf8');
}
export function verifyInterruptedRestartPreparation(request,approval,binding,evidence,publicKey,pin,now=Date.now()){
 try{
  const payload=interruptedRestartPreparationPayload(approval);
  if(!interruptedContinuationMatchesCurrent(request,binding)||approval.requestId!==request.requestId||approval.requestDigest!==interruptedContinuationRequestDigest(request)||!['reviewReceiptDigest','hydrationApprovalDigest','hydrationReceiptDigest'].every(k=>hex(evidence?.[k])&&approval[k]===evidence[k])||evidence.allTransactionsCommitted!==true||evidence.stateReconstructed!==true||!hex(pin)||typeof approval.signature!=='string'||approval.signature.length>1024||! /^[A-Za-z0-9+/]+={0,2}$/.test(approval.signature)||!Number.isFinite(now))throw Error('Restart preparation binding differs.');
  const issue=Date.parse(approval.issuedAt),expiry=Date.parse(approval.expiresAt);
  if(issue<Date.parse(request.createdAt)||issue>now||expiry<=now||expiry<=issue||expiry-issue>86400000)throw Error('Restart preparation expired.');
  const key=createPublicKey(publicKey),signature=Buffer.from(approval.signature,'base64');
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<3072||hash(key.export({type:'spki',format:'der'}))!==pin||signature.toString('base64')!==approval.signature||signature.length!==Math.ceil(key.asymmetricKeyDetails.modulusLength/8)||!verify('sha256',payload,{key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},signature))throw Error('Untrusted restart preparation approval.');
  return {state:'restart-preparation-signature-matched',requestId:request.requestId,approvalDigest:hash(JSON.stringify([payload.toString('base64'),approval.signature])),...continuationBlocked};
 }catch{return {state:'restart-preparation-denied',...continuationBlocked};}
}
export function verifyConfiguredRestartPreparation(request,approval,binding,evidence){
 if(!supportRecoveryPublicKey||!hex(supportRecoveryKeyFingerprint))return {state:'support-trust-not-provisioned',...continuationBlocked};
 return verifyInterruptedRestartPreparation(request,approval,binding,evidence,supportRecoveryPublicKey,supportRecoveryKeyFingerprint);
}
