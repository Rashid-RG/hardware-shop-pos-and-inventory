import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign,constants} from 'node:crypto';
import {makeSupportRequest,supportRequestDigest,supportApprovalPayload,verifySupportApproval,verifyConfiguredSupportApproval,matchesArchivedSupportReview,matchesConfiguredArchivedSupportReview,supportBackupInventoryDigest,supportRequestMatchesCurrent} from '../scripts/writer-loss-support-approval.mjs';
test('support approval is bound to the request, trusted key, purpose and time',()=>{
 const h=c=>c.repeat(64),r=makeSupportRequest({incidentDigest:h('a'),evidenceDigest:h('b'),archiveSha256:h('c'),backupInventoryDigest:h('1'),releaseDigest:h('2'),database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},operator:{id:'one-admin',revisionDigest:h('d')}});
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const pem=publicKey.export({type:'spki',format:'pem'}),pin=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
 const now=Date.parse(r.createdAt)+1000,a={schema:1,kind:'rs-nextward-recovery-review-approval',requestId:r.requestId,requestDigest:supportRequestDigest(r),decision:'approve-independent-review',reviewReference:'TEST-1',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
 a.signature=sign('sha256',supportApprovalPayload(a),{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const result=verifySupportApproval(r,a,pem,pin,now);
 assert.equal(result.state,'support-signature-matched');assert.equal(result.recoveryAllowed,false);
 assert.equal(verifySupportApproval({...r,archiveSha256:h('e')},a,pem,pin,now).state,'support-approval-denied');
 assert.equal(verifySupportApproval(r,a,pem,h('f'),now).state,'support-approval-denied');
 assert.equal(verifySupportApproval(r,a,pem,pin,now+60001).state,'support-approval-denied');
 assert.equal(verifySupportApproval(r,{...a,reviewReference:'changed'},pem,pin,now).state,'support-approval-denied');
 assert.equal(verifyConfiguredSupportApproval(r,a).state,"support-approval-denied");
 assert.ok(!JSON.stringify(r).includes('one-admin'));assert.ok(!JSON.stringify(r).includes(h('d')));
});

test('support request binds complete backup, release, database and current account revision',()=>{
 const h=c=>c.repeat(64),db={database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},operator={id:'one-admin',revisionDigest:h('d')};
 const inventory={'ars-test.dump':h('c'),'ars-test.dump.sha256':h('1'),'ars-test-uploads.zip':h('2'),'ars-test-uploads.zip.sha256':h('3')};
 const context={incident:{state:'reconciliation-required',incidentDigest:h('a')},evidence:{state:'evidence-matched',evidenceDigest:h('b')},backup:{state:'archive-integrity-matched',archiveSha256:h('c'),incidentDigest:h('a'),uploadsIncluded:true},inventory,release:{digest:h('e')},expected:db,operator};
 const r=makeSupportRequest({incidentDigest:h('a'),evidenceDigest:h('b'),archiveSha256:h('c'),backupInventoryDigest:supportBackupInventoryDigest(inventory),releaseDigest:h('e'),database:db,operator});
 assert.equal(supportRequestMatchesCurrent(r,context),true);
 assert.equal(supportRequestMatchesCurrent(r,{...context,operator:{...operator,revisionDigest:h('f')}}),false);
 assert.equal(supportRequestMatchesCurrent(r,{...context,release:{digest:h('f')}}),false);
 assert.equal(supportRequestMatchesCurrent(r,{...context,inventory:{...inventory,'ars-test-uploads.zip':h('f')}}),false);
 assert.equal(supportRequestMatchesCurrent(r,{...context,expected:{...db,databaseOid:'457'}}),false);
});

test('interrupted continuation approval binds fresh comparison and distinct signature purpose',async()=>{
 const {makeInterruptedContinuationRequest,interruptedContinuationRequestDigest,interruptedContinuationApprovalPayload,verifyInterruptedContinuationApproval,verifyConfiguredInterruptedContinuation}=await import('../scripts/writer-loss-support-approval.mjs');
 const h=c=>c.repeat(64);
 const binding={incidentDigest:h('a'),coldStartDigest:h('b'),attemptDigest:h('c'),lastCheckpointDigest:h('d'),recordedStages:3,journalVersion:2,pendingStage:4,pendingIntentDigest:h('8'),releaseDigest:h('e'),serverDigest:h('f'),configurationDigest:h('1'),databaseBindingDigest:h('2'),backupInventoryDigest:h('3'),tableSetDigest:h('4'),catalogDigest:h('5'),restoredCatalogDigest:h('8'),sequenceDigest:h('6'),uploadsDigest:h('7'),schemaReceiptDigest:h('9'),continuationPlanDigest:h('a'),database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},selectedChecksMatched:true};
 const r=makeInterruptedContinuationRequest(binding);
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const pem=publicKey.export({type:'spki',format:'pem'}),pin=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
 const now=Date.parse(r.createdAt)+1000;
 const a={schema:1,kind:'rs-nextward-interrupted-continuation-review',requestId:r.requestId,requestDigest:interruptedContinuationRequestDigest(r),decision:'approve-selected-evidence-review',reviewReference:'TEST-CONTINUATION',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
 a.signature=sign('sha256',interruptedContinuationApprovalPayload(a),{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const verify=(current,approval=a,at=now)=>verifyInterruptedContinuationApproval(r,approval,current,pem,pin,at);
 const ok=verify(binding);
 assert.equal(ok.state,'interrupted-review-signature-matched');
 assert.equal(ok.automaticReplayAllowed,false);assert.equal(ok.fullSchemaVerified,false);
 for(const patch of [{attemptDigest:h('9')},{lastCheckpointDigest:h('9')},{recordedStages:4},{journalVersion:1},{pendingIntentDigest:h('9')},{continuationPlanDigest:h('f')},{pendingStage:null,pendingIntentDigest:null},{uploadsDigest:h('9')},{sequenceDigest:h('9')},{restoredCatalogDigest:h('9')},{tableSetDigest:h('9')},{selectedChecksMatched:false}])assert.equal(verify({...binding,...patch}).state,'interrupted-review-denied');
 assert.equal(verify(binding,{...a,kind:'rs-nextward-recovery-review-approval'}).state,'interrupted-review-denied');
 assert.equal(verify(binding,a,now+60001).state,'interrupted-review-denied');
 assert.equal(verifyConfiguredInterruptedContinuation(r,a,binding).state,"interrupted-review-denied");
});

test('retained continuation receipt is deterministic, bound to the verified request and never authorizes replay',async()=>{
 const {makeInterruptedContinuationRequest,interruptedContinuationRequestDigest,makeInterruptedReviewReceipt}=await import('../scripts/writer-loss-support-approval.mjs');
 const h=c=>c.repeat(64);
 const binding={incidentDigest:h('a'),coldStartDigest:h('b'),attemptDigest:h('c'),lastCheckpointDigest:h('d'),recordedStages:3,journalVersion:2,pendingStage:4,pendingIntentDigest:h('8'),releaseDigest:h('e'),serverDigest:h('f'),configurationDigest:h('1'),databaseBindingDigest:h('2'),backupInventoryDigest:h('3'),tableSetDigest:h('4'),catalogDigest:h('5'),restoredCatalogDigest:h('8'),sequenceDigest:h('6'),uploadsDigest:h('7'),schemaReceiptDigest:h('9'),continuationPlanDigest:h('a'),database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},selectedChecksMatched:true};
 const request=makeInterruptedContinuationRequest(binding),requestDigest=interruptedContinuationRequestDigest(request);
 const approval={schema:1,kind:'rs-nextward-interrupted-continuation-review',requestId:request.requestId,requestDigest,decision:'approve-selected-evidence-review',reviewReference:'REVIEW-1',issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),signature:'YWJj',extra:'not retained'};
 const verified={state:'interrupted-review-signature-matched',requestId:request.requestId,requestDigest,expiresAt:approval.expiresAt,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,fullSchemaVerified:false};
 const receipt=makeInterruptedReviewReceipt(request,approval,binding,verified);
 assert.deepEqual(receipt,makeInterruptedReviewReceipt(request,approval,binding,verified));
 assert.equal(receipt.automaticReplayAllowed,false);
 assert.equal(receipt.approval.extra,undefined);
 assert.throws(()=>makeInterruptedReviewReceipt(request,approval,{...binding,attemptDigest:h('9')},verified),/Verified interrupted/);
 assert.throws(()=>makeInterruptedReviewReceipt(request,approval,binding,{...verified,recoveryAllowed:true}),/Verified interrupted/);
 assert.notEqual(receipt.approvalDigest,makeInterruptedReviewReceipt(request,{...approval,signature:'ZGVm'},binding,verified).approvalDigest);
});

test('restart preparation requires a distinct signature and exact prior evidence',async()=>{
 const {makeInterruptedContinuationRequest,interruptedContinuationRequestDigest,interruptedRestartPreparationPayload,verifyInterruptedRestartPreparation}=await import('../scripts/writer-loss-support-approval.mjs');
 const h=c=>c.repeat(64);
 const binding={incidentDigest:h('a'),coldStartDigest:h('b'),attemptDigest:h('c'),lastCheckpointDigest:h('d'),recordedStages:21,journalVersion:2,pendingStage:null,pendingIntentDigest:null,releaseDigest:h('e'),serverDigest:h('f'),configurationDigest:h('1'),databaseBindingDigest:h('2'),backupInventoryDigest:h('3'),tableSetDigest:h('4'),catalogDigest:h('5'),restoredCatalogDigest:h('8'),sequenceDigest:h('6'),uploadsDigest:h('7'),schemaReceiptDigest:h('9'),continuationPlanDigest:h('a'),database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},selectedChecksMatched:true};
 const request=makeInterruptedContinuationRequest(binding);
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const pem=publicKey.export({type:'spki',format:'pem'}),pin=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex'),now=Date.parse(request.createdAt)+1000;
 const evidence={reviewReceiptDigest:h('1'),hydrationApprovalDigest:h('2'),hydrationReceiptDigest:h('3'),allTransactionsCommitted:true,stateReconstructed:true};
 const approval={schema:1,kind:'rs-nextward-interrupted-restart-preparation',requestId:request.requestId,requestDigest:interruptedContinuationRequestDigest(request),reviewReceiptDigest:evidence.reviewReceiptDigest,hydrationApprovalDigest:evidence.hydrationApprovalDigest,hydrationReceiptDigest:evidence.hydrationReceiptDigest,decision:'prepare-read-only-restart-handoff',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
 approval.signature=sign('sha256',interruptedRestartPreparationPayload(approval),{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const check=(e=evidence,b=binding,a=approval,at=now)=>verifyInterruptedRestartPreparation(request,a,b,e,pem,pin,at);
 assert.equal(check().state,'restart-preparation-signature-matched');
 assert.equal(check().startupAllowed,false);
 for(const patch of [{hydrationReceiptDigest:h('9')},{reviewReceiptDigest:h('9')},{allTransactionsCommitted:false},{stateReconstructed:false}])assert.equal(check({...evidence,...patch}).state,'restart-preparation-denied');
 assert.equal(check(evidence,{...binding,attemptDigest:h('8')}).state,'restart-preparation-denied');
 assert.equal(check(evidence,binding,{...approval,kind:'rs-nextward-interrupted-hydration-approval'}).state,'restart-preparation-denied');
 assert.equal(check(evidence,binding,approval,now+60001).state,'restart-preparation-denied');
});

test('archived support signature remains bound to closure time and exact evidence',()=>{
 const h=c=>c.repeat(64),database={database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'};
 const request=makeSupportRequest({incidentDigest:h('a'),evidenceDigest:h('b'),archiveSha256:h('c'),backupInventoryDigest:h('d'),releaseDigest:h('e'),database,operator:{id:'fixture',revisionDigest:h('f')}});
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const pem=publicKey.export({type:'spki',format:'pem'}),pin=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex'),start=Date.parse(request.createdAt)+1000;
 const response={schema:1,kind:'rs-nextward-recovery-review-approval',requestId:request.requestId,requestDigest:supportRequestDigest(request),decision:'approve-independent-review',reviewReference:'ARCHIVE-CI',issuedAt:new Date(start).toISOString(),expiresAt:new Date(start+60000).toISOString()};
 response.signature=sign('sha256',supportApprovalPayload(response),{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const record={schema:1,kind:'signed-support-closure-review',incidentDigest:h('a'),evidenceDigest:h('b'),request,response,recordedAt:new Date(start+500).toISOString(),signatureReviewDigest:createHash('sha256').update(JSON.stringify([supportRequestDigest(request),response.signature])).digest('hex'),startupAllowed:false,recoveryAllowed:false,accountingVerified:false};
 const binding={schema:1,reviewMode:'signed-support',incidentDigest:h('a'),reviewDigest:h('1'),reconciliationDigest:h('b'),finalBackupDigest:h('d'),releaseDigest:h('e'),database};
 const decision={schema:1,kind:'writer-loss-closure-decision',binding,files:{'.ars-support-review.json':h('1')},retainedAt:new Date(start+1000).toISOString(),liveRestorePerformed:false,operationalReady:false};
 const check=(r=record,b=binding,d=decision,at=start+120000,key=pem,pinned=pin)=>matchesArchivedSupportReview(r,b,d,key,pinned,at);
 assert.equal(check(),true,'Previously valid closure is not invalidated by later expiry');
 assert.equal(check(record,binding,{...decision,retainedAt:response.expiresAt}),false);
 assert.equal(check({...record,recordedAt:new Date(start-1).toISOString()}),false);
 assert.equal(check(record,binding,decision,start),false);
 assert.equal(check({...record,response:{...response,reviewReference:'altered'}}),false);
 assert.equal(check({...record,signatureReviewDigest:h('2')}),false);
 assert.equal(check({...record,recoveryAllowed:true}),false);
 for(const patch of [{incidentDigest:h('2')},{reconciliationDigest:h('2')},{finalBackupDigest:h('2')},{releaseDigest:h('2')},{database:{...database,databaseOid:'457'}}]){
  const changed={...binding,...patch};
  assert.equal(check(record,changed,{...decision,binding:changed}),false);
 }
 assert.equal(check(record,binding,{...decision,files:{'.ars-support-review.json':h('2')}}),false);
 assert.equal(check(record,binding,decision,start+120000,pem,h('3')),false);
 assert.equal(matchesConfiguredArchivedSupportReview(record,binding,decision),false);
});
