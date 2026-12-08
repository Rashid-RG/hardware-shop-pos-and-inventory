import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCloudCutoverAdmission,rollbackTableDigest} from '../scripts/windows-cloud-cutover-admission.mjs';
const a='a'.repeat(64),b='b'.repeat(64);
const tables={products:{rows:1,sha256:a},customers:{rows:0,sha256:b}};
const catalog={schema:2,profile:'restore-portable-v1',catalogDigest:a,sequenceDigest:b,catalogCount:20,sequenceCount:1};
const originalUploads={schema:1,digest:a,fileCount:2,directoryCount:1},stagedUploads={...originalUploads,digest:b};
const identity={database:'hardware_pos_ars',databaseOid:'1234',systemIdentifier:'1234567890'};
const stem='ars-hardware_pos_ars-20261209-123456-000-'+ 'a'.repeat(32)+'-v2-with-uploads';
const copyId='12345678-1234-4123-8123-123456789abc',drillId='12345678-1234-4123-8123-123456789abd';
const archive='ars-hardware_pos_ars-20261209-123456-000-'+ 'b'.repeat(32)+'-with-uploads.dump',zip=archive.slice(0,-5)+'-uploads.zip';
const maintenanceDigest='A'.repeat(64)+':'+'B'.repeat(64),configDigest='C'.repeat(64);
const drill={copyId,drillId,stem,restoreTestPassed:true,operationalRecoveryAuthorized:false,isolation:'separate-postgres-instance',uploadArchiveChecked:true,memberDigests:{[stem+'-uploads.zip']:b},sourceEvidence:{schema:1,sourceComparison:'all-public-tables-matched',tableCount:8,tableDigest:a,portableCatalog:catalog},businessIntegrity:{packaging:{status:'structural-check-passed',negativeStock:'0',invalidSaleSnapshots:'0',invalidPurchaseSnapshots:'0',mixedStockModes:'0',invalidConfigurations:0,checkedConfigurations:0},accounting:{status:'structural-check-passed',journals:'0',unbalancedJournals:'0',orphanLines:'0'}}};
const receipt={schema:1,kind:'cloud-recovery-protected-rollback-observation',copyId,drillId,stem,database:identity,archive,archiveSha256:a,uploadArchiveDigest:b,tableCount:2,tableDigest:rollbackTableDigest(tables),portableCatalog:catalog,originalUploads,stagedUploads:{archiveDigest:b,inventory:stagedUploads,stagedFilesMatched:true,operationalUploadsChanged:false,operationalRecoveryAuthorized:false},maintenanceDigest,configDigest,sharedProtectionScopeObserved:true,isolatedRestorePassed:true,allPublicTablesMatched:true,uploadArchiveReadable:true,operationalRecoveryAuthorized:false,finalRollbackBackupVerified:false,continuousExclusionVerified:false};
const archiveDigests={[archive]:a,[archive+'.sha256']:b,[zip]:b,[zip+'.sha256']:a};
const args={receipt,drill,identity,tables,catalog,originalUploads,stagedUploads,archiveDigests,maintenanceDigest,configDigest};
test('fresh admission binds exact recovery evidence without granting startup',()=>{
 const result=validateCloudCutoverAdmission(args);
 assert.equal(result.operationalRecoveryAuthorized,false);assert.equal(result.startupAllowed,false);assert.equal(result.continuousExclusionVerified,false);
 assert.equal(result.originalTableDigest,receipt.tableDigest);
});
test('changed data, sequence, uploads, archive, identity or maintenance blocks cutover',()=>{
 for(const patch of [
  {tables:{...tables,products:{rows:2,sha256:a}}},
  {catalog:{...catalog,sequenceDigest:a}},
  {originalUploads:{...originalUploads,digest:b}},
  {stagedUploads:{...stagedUploads,fileCount:3}},
  {archiveDigests:{...archiveDigests,[zip]:a}},
  {identity:{...identity,databaseOid:'2345'}},
  {maintenanceDigest:'D'.repeat(64)+':'+'B'.repeat(64)},
  {drill:{...drill,uploadArchiveChecked:false}},
  {receipt:{...receipt,operationalRecoveryAuthorized:true}}
 ])assert.throws(()=>validateCloudCutoverAdmission({...args,...patch}));
});
