// TEST only. Verify an independent review for the prepared timeout snapshot.
// No incident mutation, credential storage, writer transfer or launch authority.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {makeSupportRequest,supportBackupInventoryDigest,supportRequestDigest,
 verifyConfiguredSupportApproval} from './writer-loss-support-approval.mjs';
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,approvalGranted:false,
 automaticReplayAllowed:false,operationalReady:false,accountingVerified:false});
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const check=(ok,code)=>{if(ok!==true)throw Object.assign(Error('Held review unavailable.'),{reviewCode:code});};
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

// Use a separate evidence purpose. Never claim an ordinary reconciliation
// snapshot exists, and never create its folder to make legacy checks pass.
function inputs({prepared,reference,incident,receipt,release,inventory,database,auth},version='1.1.10'){
 check(prepared?.schema===1&&prepared.kind==='held-timeout-review-reference'&&
  prepared.route==='SUPPORT-REVIEW'&&valid(reference)&&prepared.reference===reference&&
  ['approvalGranted','startupAllowed','recoveryAllowed','automaticReplayAllowed'].every(k=>prepared[k]===false),'REFERENCE');
 check(auth?.state==='single-admin-credential-verified'&&auth.credentialsVerified===true&&
  auth.distinctAccountsVerified===false&&auth.startupAllowed===false&&auth.recoveryAllowed===false&&
  auth.independenceVerified===false,'OPERATOR');
 check(incident?.state==='reconciliation-required'&&valid(incident.incidentDigest)&&
  receipt?.incidentDigest===incident.incidentDigest&&receipt.state==='fresh-incident-backup-verified'&&
  receipt.observationOnly===true&&receipt.liveRestorePerformed===false&&receipt.recoveryAllowed===false&&
  receipt.startupAllowed===false&&valid(receipt.archiveSha256)&&valid(receipt.tableSetDigest)&&
  typeof receipt.archive==='string'&&/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(receipt.archive),'BACKUP');
 const stem=receipt.archive.slice(0,-5);
 const names=[receipt.archive,stem+'-uploads.zip',...(stem.includes('-v2-')?[stem+'.manifest.json']:[])];
 check(inventory?.[receipt.archive]===receipt.archiveSha256&&
  same(Object.keys(inventory).sort(),names.flatMap(n=>[n,n+'.sha256']).sort()),'INVENTORY');
 check(release?.version===version&&release.provenance==='signed-source-and-local-build'&&
  release.activationAllowed===false&&valid(release.digest)&&valid(release.serverDigest),'RELEASE');
 return {incidentDigest:incident.incidentDigest,archiveSha256:receipt.archiveSha256,
  evidenceDigest:digest([version==='1.1.13'?'ARS Windows owner timeout 1.1.13':'ARS protected Windows timeout review v1',reference,receipt.tableSetDigest,release.serverDigest]),
  releaseDigest:release.digest,backupInventoryDigest:supportBackupInventoryDigest(inventory),database,operator:auth.operator};
}

export function prepareHeldSupport(context){
 const request=makeSupportRequest(inputs(context));
 return Object.freeze({state:'held-support-request-prepared',request,requestDigest:supportRequestDigest(request),
  reviewReference:'ARS-HELD-TEST-1.1.10 '+context.reference,...blocked});
}

// Always reconstruct from fresh observations. No caller-supplied key or clock.
// This is evidence for a subsequent guarded handoff, never a reusable ticket.
export function checkHeldSupport(context,request,approval){
 try{
  const fresh=prepareHeldSupport(context);
  const expected={...fresh.request,requestId:request.requestId,createdAt:request.createdAt};
  check(same(request,expected)&&new Date(request.createdAt).toISOString()===request.createdAt&&
   Date.parse(request.createdAt)>=Date.parse(context.receipt.recordedAt)&&
   approval?.reviewReference===fresh.reviewReference,'REQUEST');
  const signed=verifyConfiguredSupportApproval(request,approval);
  check(signed.state==='support-signature-matched'&&signed.requestDigest===supportRequestDigest(expected),'SIGNATURE');
  return Object.freeze({state:'held-independent-review-matched',requestDigest:signed.requestDigest,
   expiresAt:signed.expiresAt,...blocked});
 }catch{return Object.freeze({state:'held-independent-review-unavailable',...blocked});}
}

// A matching owner is never an independent reviewer. This separate observation
// cannot enter the support approval or writer-probe path.
export function compareOwnerRequest(context,request){
 const fresh=prepareHeldSupport(context);
 check(same(request,{...fresh.request,requestId:request?.requestId,createdAt:request?.createdAt})&&
   new Date(request.createdAt).toISOString()===request.createdAt&&
   Date.parse(context.receipt.recordedAt)<=Date.parse(request.createdAt)&&Date.parse(request.createdAt)<=Date.now(),'REQUEST');
 return Object.freeze({state:'held-owner-request-matched',requestDigest:supportRequestDigest(request),
   independenceVerified:false,businessTrafficAllowed:false,...blocked});
}

// Only a local comparison. Build in memory, never accept a saved decision.
export function compareOwner112(context,previous){
 const fresh=makeSupportRequest(inputs(context,'1.1.13'));
 const request=previous??fresh;
 check(same(request,{...fresh,requestId:request.requestId,createdAt:request.createdAt})&&
  Date.parse(context.receipt.recordedAt)<=Date.parse(request.createdAt)&&Date.parse(request.createdAt)<=Date.now(),'REQUEST');
 const proof=Object.freeze({state:'held-owner-request-matched',requestDigest:supportRequestDigest(request),
  independenceVerified:false,businessTrafficAllowed:false,...blocked});
 return {request,proof};
}
