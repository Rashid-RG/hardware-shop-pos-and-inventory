import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {planProtectedMigration} from '../scripts/windows-coordinator-migration-execution-plan.mjs';
import {composeInstalledCoordinatorHost} from '../scripts/installed-coordinator-host-composition.mjs';
const d=x=>x.repeat(64),id='1'.repeat(32);
function fixture(){
 const state=join(process.cwd(),'fixture-state'),toolProject=join(process.cwd(),'original');
 const previous={project:toolProject,version:'1.0.12',digest:d('a'),serverDigest:d('b')},candidate={project:join(state,'prepared-releases','1.0.15'),version:'1.0.15',digest:d('c'),serverDigest:d('d')};
 const review={schema:1,kind:'windows-coordinator-migration-bound-review',originalVersion:'1.0.12',candidateVersion:'1.0.15',candidateDigest:d('c'),candidateServerDigest:d('d'),candidateArchiveDigest:d('e'),sourceCommit:'a'.repeat(40),payloadDigest:d('f'),supportManifestDigest:d('1'),originalIdentityVerified:true,publisherTrustVerified:true,databaseBindingVerified:true,candidateVerified:true,currentOfferVerified:true,executionAllowed:false,migrationAllowed:false,activationAllowed:false};
 return {loc:{platform:'win32',state},toolProject,previous,candidate,review,windowsImages:{previous:'sha256:'+d('2'),candidate:'sha256:'+d('3')},expected:{database:'hardware_pos_ars',databaseOid:'123',systemIdentifier:'456'},confirmation:'INSTALL VERIFIED COORDINATOR MIGRATION'};
}
test('migration plan selects exact candidate tools but grants no authority',()=>{
 const f=fixture(),p=planProtectedMigration(f);
 assert.deepEqual(p.correctedToolkit,f.candidate);assert.deepEqual(p.expected,f.expected);
 assert.equal(p.toolProject,f.toolProject);
 for(const k of ['executionAllowed','migrationAllowed','activationAllowed'])assert.equal(p[k],false);
});
test('missing approval, mismatched original, invalid database and mutable image rejected',()=>{
 const f=fixture();
 for(const patch of [{confirmation:'INSTALL VERIFIED UPDATE'},{toolProject:join(process.cwd(),'other')},{expected:{...f.expected,database:'other'}},{windowsImages:{...f.windowsImages,candidate:'node:22'}}])assert.throws(()=>planProtectedMigration({...f,...patch}));
});
test('recovery requires exact retained migration evidence and unchanged journal',()=>{
 const f=fixture(),p=planProtectedMigration(f);
 const r={schema:1,kind:'installed-recovery-review',id,state:'protected-rollback-review',phase:'candidate-selected',activationAllowed:false,recoveryAuthorized:false,binding:{id,previous:f.previous,candidate:f.candidate,database:f.expected,journalRevision:d('4'),holdDigest:d('5'),migrationBinding:p.migrationBinding}};
 const retainedReview={...f.review,kind:'windows-coordinator-migration-recovery-toolkit-review',id,retainedToolkitVerified:true,currentOfferVerified:false};
 const recovery={...f,review:retainedReview,confirmation:'RECOVER VERIFIED COORDINATOR MIGRATION',recoveryId:id,recoveryReview:r,latestRecoveryReview:r};
 assert.equal(planProtectedMigration(recovery).recoveryId,id);
 assert.throws(()=>planProtectedMigration({...recovery,latestRecoveryReview:{...r,binding:{...r.binding,journalRevision:d('6')}}}),/changed after review/);
 assert.throws(()=>planProtectedMigration({...recovery,review:{...retainedReview,payloadDigest:d('7')}}),/exact retained/);
 assert.throws(()=>planProtectedMigration({...recovery,review:f.review}),/Non-authorizing migration review/);
 assert.throws(()=>planProtectedMigration({...f,review:retainedReview}),/Non-authorizing migration review/);
 assert.throws(()=>planProtectedMigration({...recovery,review:{...retainedReview,id:'9'.repeat(32)}}),/Non-authorizing migration review/);
 assert.throws(()=>planProtectedMigration({...f,recoveryReview:r}),/fresh migration/);
});
test('shared host refuses missing adapters and wrong platform toolkit',()=>{
 assert.throws(()=>composeInstalledCoordinatorHost({}),/adapters required/);
 assert.throws(()=>composeInstalledCoordinatorHost({loc:{platform:'linux'},native:{assertMutex(){}},database:{assertConfiguration(){}},releaseHost:{verifyRelease(){}},correctedToolkit:{}}),/requires Windows/);
});
test('shared host keeps native mutex and configuration checks',async()=>{
 const loc={platform:process.platform==='win32'?'win32':'linux'};
 let locked=true,config=true;
 const host=composeInstalledCoordinatorHost({loc,toolProject:process.cwd(),native:{async assertMutex(){return locked;}},database:{async assertConfiguration(){return config;}},releaseHost:{async verifyRelease(){return true;}},windowsImages:fixture().windowsImages});
 assert.equal(await host.assertInstallation(),true);assert.equal(await host.withMutex(()=>42),42);
 config=false;assert.equal(await host.assertInstallation(),false);locked=false;
 await assert.rejects(host.withMutex(()=>assert.fail('mutex lost')),/mutex lost/);
});
