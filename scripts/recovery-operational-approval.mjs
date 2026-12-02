// Distinct operational authorization, never a marker-clearance instruction.
import {createHash,createPublicKey,verify,constants,randomUUID} from 'node:crypto';
import {supportRecoveryPublicKey,supportRecoveryKeyFingerprint} from './writer-loss-support-trust.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const fields=['incidentDigest','releaseDigest','coldStartDigest','attemptDigest','preparationDigest','originalAttemptDigest','initializedDigest','instanceDigest','schemaReceiptDigest','tableSetDigest','catalogDigest','restoredCatalogDigest','sequenceDigest','uploadsDigest'];
const checks=['businessBaselineMatched','expandedCatalogMatched','independentCatalogMatched','uploadsMatched','readinessObserved'];
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,schemaReplayAllowed:false,automaticReplayAllowed:false,fullSchemaVerified:false};
function observationBinding(o){
 if(o?.schema!==1||o.kind!=='writer-loss-interrupted-readiness-observation'||!fields.every(k=>hex(o[k]))||!checks.every(k=>o[k]===true)||!Object.keys(blocked).every(k=>o[k]===false)||!Number.isSafeInteger(o.pid)||o.pid<1||typeof o.version!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(o.version)||typeof o.startedUtc!=='string'||!/^\d{15,20}$/.test(o.startedUtc))throw Error('Verified readiness observation required.');
 return [...fields.map(k=>o[k]),o.pid,o.version,o.startedUtc];
}
export function makeOperationalApprovalRequest(observation,observationDigest){
 if(!hex(observationDigest))throw Error('Exact retained readiness receipt digest required.');
 const binding=observationBinding(observation);
 return Object.freeze({schema:1,kind:'rs-nextward-operational-approval-request',requestId:randomUUID(),observationDigest,binding:Object.freeze(binding),createdAt:new Date().toISOString(),...blocked});
}
export function operationalRequestDigest(request){
 if(request?.schema!==1||request.kind!=='rs-nextward-operational-approval-request'||!uuid(request.requestId)||!hex(request.observationDigest)||!Array.isArray(request.binding)||request.binding.length!==fields.length+3||!request.binding.slice(0,fields.length).every(hex)||!Number.isFinite(Date.parse(request.createdAt))||!Object.keys(blocked).every(k=>request[k]===false))throw Error('Invalid operational request.');
 return hash(JSON.stringify([request.schema,request.kind,request.requestId,request.observationDigest,request.binding,request.createdAt]));
}
export function operationalRequestMatchesObservation(request,observation,digest){
 try{return request.observationDigest===digest&&hex(operationalRequestDigest(request))&&JSON.stringify(request.binding)===JSON.stringify(observationBinding(observation));}catch{return false;}
}
export function operationalApprovalPayload(a){
 if(a?.schema!==1||a.kind!=='rs-nextward-operational-approval'||a.decision!=='approve-operational-release'||!uuid(a.requestId)||!hex(a.requestDigest)||!hex(a.observationDigest)||!Number.isFinite(Date.parse(a.issuedAt))||!Number.isFinite(Date.parse(a.expiresAt)))throw Error('Invalid operational approval.');
 return Buffer.from(JSON.stringify(['RS Nextward operational release authorization v1',a.schema,a.kind,a.requestId,a.requestDigest,a.observationDigest,a.decision,a.issuedAt,a.expiresAt]),'utf8');
}
export function verifyOperationalApproval(request,approval,observation,observationDigest,pem,pin,now=Date.now()){
 try{
  const payload=operationalApprovalPayload(approval);
  if(approval.requestId!==request.requestId||approval.requestDigest!==operationalRequestDigest(request)||!operationalRequestMatchesObservation(request,observation,observationDigest)||approval.observationDigest!==observationDigest||!hex(pin)||!Number.isFinite(now)||typeof approval.signature!=='string'||approval.signature.length>1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(approval.signature))throw Error('Operational approval binding differs.');
  const issue=Date.parse(approval.issuedAt),expiry=Date.parse(approval.expiresAt);
  if(issue<Date.parse(request.createdAt)||issue>now||expiry<=now||expiry<=issue||expiry-issue>86400000)throw Error('Operational approval expired.');
  const key=createPublicKey(pem),sig=Buffer.from(approval.signature,'base64');
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<3072||hash(key.export({type:'spki',format:'der'}))!==pin||sig.toString('base64')!==approval.signature||sig.length!==Math.ceil(key.asymmetricKeyDetails.modulusLength/8)||!verify('sha256',payload,{key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},sig))throw Error('Untrusted operational approval.');
  return {state:'operational-review-signature-matched',approvalDigest:hash(JSON.stringify([payload.toString('base64'),approval.signature])),...blocked};
 }catch{return {state:'operational-review-denied',...blocked};}
}
export function verifyConfiguredOperationalApproval(request,approval,observation,digest){
 if(!supportRecoveryPublicKey||!hex(supportRecoveryKeyFingerprint))return {state:'support-trust-not-provisioned',...blocked};
 return verifyOperationalApproval(request,approval,observation,digest,supportRecoveryPublicKey,supportRecoveryKeyFingerprint);
}
