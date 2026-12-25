import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesProtectedObservation} from '../scripts/writer-loss-authenticated-handoff.mjs';
import {findingFollowupScope} from '../scripts/writer-loss-artifacts.mjs';
import {acceptableEvidence,recoveryReviewCapabilities} from '../scripts/writer-loss-approval-workflow.mjs';
const sections={business:'selected-checks-match',financial:'credit-review',inventory:'stock-link-review',
 partnerPayroll:'selected-checks-match',stockPayables:'estimate-review',partner:'inactive-verified',
 imports:'inactive-verified',payroll:'inactive-verified'};
const e={state:'evidence-matched',evidenceDigest:'a'.repeat(64),sections,allSectionsAvailable:true};
const current={sections:{...sections},allSectionsAvailable:true,consistentAcrossSections:true,recoveryAllowed:false,startupAllowed:false};
for(const support of [false,true])test('final protected comparison requires unchanged evidence, support='+support,()=>{
 const review={state:support?'support-review-matched':'credential-bound-review-matched',reviewDigest:'b'.repeat(64),recoveryAllowed:false};
 const match=(r=review,v=e,c=current)=>matchesProtectedObservation(r,v,c,{support});
 assert.equal(match(),true);
 assert.equal(match({...review,state:'missing'}),false);
 assert.equal(match(review,{...e,allSectionsAvailable:false}),false);
 assert.equal(match(review,e,{...current,consistentAcrossSections:false}),false);
 for(const k of Object.keys(sections)){
  const changed={...sections,[k]:'review-required'};
  assert.equal(match(review,e,{...current,sections:changed}),false);
  assert.equal(match(review,{...e,sections:changed},{...current,sections:changed}),false);
 }
});
test('operator findings permit follow-up but never approval or restart',()=>{
 const r={reviewEntry:'retained',reviewIncident:'c'.repeat(64),unresolvedFindings:['inventory'],
  startupAllowed:false,recoveryAllowed:false,reconciliation:current,checks:{incidentRetained:true,databaseIdentityMatched:true,
  noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true}};
 assert.deepEqual(findingFollowupScope(r,e).topics,['inventory']);
 assert.equal(acceptableEvidence(e,r),false);
 assert.equal(findingFollowupScope(r,{...e,sections:{...sections,imports:'unavailable'}}),null);
 assert.equal(recoveryReviewCapabilities().dualAdminActivationAvailable,false);
 assert.equal(recoveryReviewCapabilities().supportActivationAvailable,false);
});

import {legacyCreditComparison,describeApprovalBlockers} from '../scripts/writer-loss-approval-workflow.mjs';
import {retainedReviewHint} from '../scripts/writer-loss-inspection.mjs';
test('retained 1.0.53 credit review and new credit snapshot stay separate and blocked',()=>{
 const saved=Object.freeze({...e,sections:Object.freeze({...sections,financial:'review-required',inventory:'review-required',
  partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage'})});
 const r={reviewEntry:'retained',reviewIncident:'c'.repeat(64),unresolvedFindings:[],
  startupAllowed:false,recoveryAllowed:false,reconciliation:current,checks:{incidentRetained:true,databaseIdentityMatched:true,
  noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true}};
 const decision=describeApprovalBlockers(saved,r);
 const step=retainedReviewHint({receipt:'restore-receipt-matched',evidence:saved,report:r,decision,closureEnabled:false});
 assert.equal(step,'snapshot-changed');
 assert.equal(legacyCreditComparison(step,saved,r),true);
 assert.equal(acceptableEvidence(saved,r),false);
 assert.equal(decision.state,'approval-preflight-blocked');
 assert.deepEqual(decision.sections,['financial','partner','imports','payroll','inventory']);
 assert.equal(decision.startupAllowed,false);
 assert.equal(decision.recoveryAllowed,false);
 assert.equal(legacyCreditComparison('check-failed',saved,r),false);
 assert.equal(legacyCreditComparison(step,saved,{...r,unresolvedFindings:['inventory']}),false);
 for(const k of Object.keys(sections)){
  assert.equal(legacyCreditComparison(step,{...saved,sections:{...saved.sections,[k]:'unavailable'}},r),false);
  assert.equal(legacyCreditComparison(step,saved,{...r,reconciliation:{sections:{...sections,[k]:'unavailable'}}}),false);
 }
});
