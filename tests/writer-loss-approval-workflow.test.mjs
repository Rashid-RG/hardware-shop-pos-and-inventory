import test from 'node:test';
import assert from 'node:assert/strict';
import {describeApprovalBlockers,acceptableEvidence,validApprovalInput,verifyAdminReview,recoveryReviewCapabilities,importSupportApproval} from '../scripts/writer-loss-approval-workflow.mjs';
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

test('diagnostics identify no coverage without weakening approval checks',()=>{
 const incomplete={...sections,financial:'no-coverage',stockPayables:'no-coverage',inventory:'no-coverage'};
 const e={...evidence,sections:incomplete},r={...report,reconciliation:{...report.reconciliation,sections:incomplete}};
 const d=describeApprovalBlockers(e,r);
 assert.equal(acceptableEvidence(e,r),false);
 assert.equal(d.state,'approval-preflight-blocked');
 assert.deepEqual(d.sections,['financial','stockPayables','inventory']);
 assert.ok(d.reasons.includes('reconciliation-incomplete-or-changed'));
 for(const key of ['startupAllowed','recoveryAllowed','accountingVerified','continuousExclusionVerified','independenceVerified'])assert.equal(d[key],false);
});
test('diagnostics distinguish stale evidence and preflight failures',()=>{
 const d=describeApprovalBlockers({state:'evidence-invalid-or-stale'},{});
 assert.ok(d.reasons.includes('retained-evidence-unverified'));
 assert.ok(d.reasons.includes('incident-preflight-unverified'));
 assert.equal(d.recoveryAllowed,false);
});
test('matched diagnostic is not operational authorization',()=>{
 const d=describeApprovalBlockers(evidence,report);
 assert.equal(d.state,'approval-preflight-matched');
 assert.deepEqual(d.reasons,[]);
 assert.equal(d.startupAllowed,false);
 assert.equal(d.recoveryAllowed,false);
});
