import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyFinalRollbackSnapshot} from '../scripts/cloud-recovery-protected-rollback.mjs';
const sha256='a'.repeat(64),archive='ars-hardware_pos_ars-20261209-000000-000-'+ 'b'.repeat(32)+'-with-uploads.dump';
const before={products:{rows:1,sha256},customers:{rows:2,sha256}};
const catalog={schema:2,profile:'restore-portable-v1',catalogDigest:sha256,sequenceDigest:sha256,catalogCount:10,sequenceCount:1};
const backup={archive,sha256};
const restored={backup:archive,sha256,restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,uploadArchiveChecked:true,tableFingerprints:before,portableCatalog:catalog};
const args={backup,restored,before,after:before,beforeCatalog:catalog,afterCatalog:catalog};
test('protected rollback snapshot matches original and isolated restored tables without authorizing activation',()=>{
 const result=verifyFinalRollbackSnapshot(args);
 assert.equal(result.allPublicTablesMatched,true);
 assert.equal(result.isolatedRestorePassed,true);
 assert.equal(result.operationalRecoveryAuthorized,false);
 assert.equal(result.continuousExclusionVerified,false);
 assert.equal(result.tableCount,2);
});
test('reject incomplete isolated rollback results',()=>{
 for(const patch of [{sha256:'b'.repeat(64)},{backup:'wrong.dump'},{restoreTestPassed:false},{liveRestoreApproved:true},{liveVolumeMounted:true},{publishedPort:true},{uploadArchiveChecked:false},{isolation:'live'}]){
  assert.throws(()=>verifyFinalRollbackSnapshot({...args,restored:{...restored,...patch}}));
 }
});
test('reject lost rows, altered local data, and changed catalog or sequences',()=>{
 assert.throws(()=>verifyFinalRollbackSnapshot({...args,after:{...before,products:{rows:2,sha256}}}));
 assert.throws(()=>verifyFinalRollbackSnapshot({...args,restored:{...restored,tableFingerprints:{products:before.products}}}));
 assert.throws(()=>verifyFinalRollbackSnapshot({...args,restored:{...restored,portableCatalog:{...catalog,sequenceDigest:'b'.repeat(64)}}}));
 assert.throws(()=>verifyFinalRollbackSnapshot({...args,afterCatalog:{...catalog,catalogDigest:'b'.repeat(64)}}));
});
