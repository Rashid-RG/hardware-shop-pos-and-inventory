import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewedTableDigest,matchesReviewedSnapshot,prepareWriterOperationalActivation} from '../scripts/writer-loss-operational-preparation.mjs';
import {supportBackupInventoryDigest} from '../scripts/writer-loss-support-approval.mjs';
const h=x=>x.repeat(64),tables={invoices:{rows:1,sha256:h('a')},products:{rows:4,sha256:h('b')}};
const inventory={'ars-test-with-uploads.dump':h('c'),'ars-test-with-uploads.dump.sha256':h('d'),'ars-test-with-uploads-uploads.zip':h('e'),'ars-test-with-uploads-uploads.zip.sha256':h('f')};
const authorization={version:'1.0.1',serverDigest:h('1'),binding:{incidentDigest:h('2'),reviewDigest:h('3'),reconciliationDigest:h('4'),releaseDigest:h('5'),finalBackupDigest:supportBackupInventoryDigest(inventory)}};
const review={schema:1,state:'protected-review-observed',incidentDigest:h('2'),reviewDigest:h('3'),evidenceDigest:h('4'),release:{version:'1.0.1',digest:h('5'),serverDigest:h('1')},fullPublicTablesMatched:true,ownershipObservedBeforeAndAfter:true,otherSessionsObserved:0,preparedTransactionsObserved:0,sectionStatusesMatched:true,startupAllowed:false,recoveryAllowed:false,tableCount:2,tableSetDigest:reviewedTableDigest(tables),backupInventory:inventory};
test('exact reviewed tables, release and all backup members are required after preflight',()=>{
 assert.equal(matchesReviewedSnapshot(review,authorization,tables,inventory),true);
 assert.equal(matchesReviewedSnapshot(review,authorization,{...tables,invoices:{rows:2,sha256:h('a')}},inventory),false);
 assert.equal(matchesReviewedSnapshot(review,authorization,{...tables,invoices:{rows:1,sha256:h('b')}},inventory),false);
 assert.equal(matchesReviewedSnapshot(review,authorization,tables,{...inventory,'ars-test-with-uploads-uploads.zip':h('a')}),false);
 assert.equal(matchesReviewedSnapshot({...review,otherSessionsObserved:1},authorization,tables,inventory),false);
 assert.equal(matchesReviewedSnapshot({...review,release:{...review.release,version:'1.0.2'}},authorization,tables,inventory),false);
 assert.throws(()=>reviewedTableDigest({}));
});
test('operational preparation remains compiled off',async()=>{
 await assert.rejects(prepareWriterOperationalActivation(),/awaits native/);
});
