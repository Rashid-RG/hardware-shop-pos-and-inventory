import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptableEvidence,validApprovalInput,verifyAdminReview,recoveryReviewCapabilities,importSupportApproval} from '../scripts/writer-loss-approval-workflow.mjs';
const sections=Object.fromEntries(['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'].map(k=>[k,'selected-checks-match']));
const evidence={state:'evidence-matched',evidenceDigest:'a'.repeat(64),allSectionsAvailable:true,sections};
const report={startupAllowed:false,recoveryAllowed:false,checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true,sections}};
test('approval requires all sections matched and a settled database',()=>{
 assert.equal(acceptableEvidence(evidence,report),true);
 assert.equal(acceptableEvidence({...evidence,sections:{...sections,inventory:'review-required'}},report),false);
 assert.equal(acceptableEvidence(evidence,{...report,checks:{...report.checks,noDatabaseActivityObserved:false}}),false);
});
test('distinct credentials and bounded reference required',()=>{
 const x={operator:{email:'one@example.test',password:'test'},reviewer:{email:'two@example.test',password:'test'},reference:'Original document reference',evidenceDigest:'a'.repeat(64)};
 assert.equal(validApprovalInput(x),true);
 assert.equal(validApprovalInput({...x,reviewer:{...x.reviewer,email:' ONE@example.test '}}),false);
 assert.equal(validApprovalInput({...x,reference:''}),false);
});
test('incorrect confirmation rejects before accessing runtime',async()=>{await assert.rejects(verifyAdminReview('/missing',{},null,'START POS'));});

test('graphical live recovery actions are unavailable before acceptance even with provisioned trust',async()=>{
 const capabilities=recoveryReviewCapabilities();
 assert.equal(capabilities.dualAdminActivationAvailable,false);
 assert.equal(capabilities.supportActivationAvailable,false);
 assert.equal(capabilities.supportTrustConfigured,true);
 await assert.rejects(importSupportApproval('/missing',{},null,'CLOSE SIGNED SUPPORT INCIDENT'),/awaits native/);
});
