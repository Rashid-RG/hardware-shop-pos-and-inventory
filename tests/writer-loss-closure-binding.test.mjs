import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {validClosureInventory} from '../scripts/writer-loss-closure.mjs';
import {makeClosureBinding,matchingReleaseReview} from '../scripts/writer-loss-closure-binding.mjs';
const h=x=>x.repeat(64),project=resolve('fixture'),archive='ars-test-with-uploads.dump';
const release={schema:1,project,version:'1.0.1',digest:h('a'),serverDigest:h('b'),provenance:'signed-source-and-local-build',activationAllowed:false};
const input={incident:{state:'reconciliation-required',incidentDigest:h('c')},review:{state:'credential-bound-review-matched',reviewDigest:h('d'),recoveryAllowed:false},evidence:{state:'evidence-matched',evidenceDigest:h('e'),recoveryAllowed:false},backup:{state:'archive-integrity-matched',archive,archiveSha256:h('f'),incidentDigest:h('c'),uploadsIncluded:true},inventory:{[archive]:h('f'),[archive+'.sha256']:h('1'),'ars-test-with-uploads-uploads.zip':h('2'),'ars-test-with-uploads-uploads.zip.sha256':h('3')},release,expected:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'}};
test('release must match both provenance observations',()=>{
 assert.equal(matchingReleaseReview(release,{...release},project,'1.0.1'),true);
 for(const x of [{serverDigest:h('c')},{activationAllowed:true},{version:'1.0.2'},{provenance:'unknown'}])assert.equal(matchingReleaseReview(release,{...release,...x},project,'1.0.1'),false);
});
test('closure binds the complete backup inventory without authorizing startup',()=>{
 const b=makeClosureBinding(input);
 assert.equal(b.releaseDigest,release.digest);assert.equal(b.incidentDigest,input.incident.incidentDigest);assert.equal(b.startupAllowed,undefined);
 assert.notEqual(b.finalBackupDigest,makeClosureBinding({...input,inventory:{...input.inventory,'ars-test-with-uploads-uploads.zip':h('4')}}).finalBackupDigest);
 assert.throws(()=>makeClosureBinding({...input,inventory:{[archive]:h('f')}}));
 assert.throws(()=>makeClosureBinding({...input,review:{...input.review,recoveryAllowed:true}}));
});

test('signed support has its own required archive inventory, never substitutes for dual-admin review',()=>{
 const b=makeClosureBinding({...input,review:{state:'support-closure-approval-retained',reviewDigest:h('d'),recoveryAllowed:false}});
 assert.equal(b.reviewMode,'signed-support');
 const files={'.ars-writer-loss.json':b.incidentDigest,'.ars-writer-drain.json':h('1'),'.ars-writer-loss-review.json':h('2'),'.ars-recovery-request.json':h('3'),'.ars-reconciliation-evidence.json':b.reconciliationDigest,'.ars-support-review.json':b.reviewDigest};
 assert.equal(validClosureInventory(b,files),true);
 assert.equal(validClosureInventory({...b,reviewMode:'dual-admin'},files),false);
 assert.equal(validClosureInventory(b,{...files,'.ars-authenticated-review.json':h('d')}),false);
 assert.equal(validClosureInventory(b,{...files,'.ars-support-review.json':h('f')}),false);
 assert.throws(()=>makeClosureBinding({...input,review:{state:'support-review-matched',reviewDigest:h('d'),recoveryAllowed:false}}));
});
