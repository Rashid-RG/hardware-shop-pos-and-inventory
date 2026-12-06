import test from 'node:test';
import assert from 'node:assert/strict';
import {settledReview,nextStage,verifyIncidentReview} from '../scripts/writer-loss-review-workflow.mjs';
test('review requires a settled database and retained verified artifacts',()=>{
 const r={startupAllowed:false,recoveryAllowed:false,checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true},reconciliation:{consistentAcrossSections:true}};
 assert.equal(settledReview(r),true);
 for(const key of Object.keys(r.checks))assert.equal(settledReview({...r,checks:{...r.checks,[key]:false}}),false);
 assert.equal(settledReview({...r,recoveryAllowed:true}),false);
});
test('only missing stages can be created and invalid evidence blocks',()=>{
 assert.equal(nextStage('restore-receipt-missing'),'restore');
 assert.equal(nextStage('restore-receipt-invalid'),'blocked');
 assert.equal(nextStage('restore-receipt-matched','request-missing'),'request');
 assert.equal(nextStage('restore-receipt-matched','request-invalid-or-stale'),'blocked');
 assert.equal(nextStage('restore-receipt-matched','request-matched','evidence-missing'),'snapshot');
 assert.equal(nextStage('restore-receipt-matched','request-matched','evidence-matched'),'ready');
 assert.equal(nextStage('restore-receipt-matched','request-matched','evidence-invalid-or-stale'),'blocked');
});
test('wrong confirmation cannot begin review',async()=>{await assert.rejects(verifyIncidentReview('/missing',{},'START POS'));});
