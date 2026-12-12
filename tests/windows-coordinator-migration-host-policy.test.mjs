import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {migrationReviewWorkerArguments,assertMigrationReviewRequest,assertMigrationExecutionRequest} from '../scripts/windows-coordinator-migration-host-policy.mjs';
test('migration worker arguments use fixed review mode and exact original path',()=>{
 const original='C:\\Users\\Test\\ARS Original',toolkitDigest='a'.repeat(64);
 assert.deepEqual(migrationReviewWorkerArguments({original,toolkitDigest}),['-MigrationReviewOnly','-RegisteredOriginalProject',original,'-MigrationToolkitDigest',toolkitDigest]);
 for(const bad of ['relative','C:\\a\\..\\b','\\\\server\\share'])assert.throws(()=>migrationReviewWorkerArguments({original:bad,toolkitDigest}));
 assert.throws(()=>migrationReviewWorkerArguments({original,toolkitDigest:'invalid'}));
});
test('client blocks mutating and unknown migration requests',()=>{
 for(const action of ['shutdown','restart','restart-cloud','restart-incident','repair-staged-review','anything'])assert.throws(()=>assertMigrationReviewRequest(action,{}),/cannot mutate/);
 for(const action of ['assert-mutex','assert-service','database-identity','release-review'])assert.equal(assertMigrationReviewRequest(action),true);
 for(const prepare of [true,undefined,'false'])assert.throws(()=>assertMigrationReviewRequest('compatibility-images',{prepare}),/cannot prepare/);
 assert.equal(assertMigrationReviewRequest('compatibility-images',{prepare:false}),true);
});
test('migration worker launch independently authenticates candidate and uses the bound toolkit only in migration mode',()=>{
 const s=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 assert.match(s,/const migration=await authenticateMigration\(\)/);
 assert.match(s,/const workerRoot=migration\?\.project\?\?toolProject/);
 assert.match(s,/candidateVerified!==true/);
 assert.match(s,/migrationAllowed!==false/);
 assert.match(s,/activationAllowed!==false/);
 assert.match(s,/receive\(0,migration\?WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS:30000\)/);
 assert.match(s,/if\(migrationReview\)assertMigrationReviewRequest\(args\[0\],args\[1\]\)/);
 assert.match(s,/const reviewRoot=migrationReview\?join\(loc.state,'prepared-releases',migrationReview.version\):toolProject/);
 assert.match(s,/const script=join\(effectiveReviewRoot,'scripts','review-windows-installed-release.ps1'\)/);
 assert.match(s,/!same\(await realpath\(effectiveReviewRoot\),effectiveReviewRoot\)/);
 assert.match(s,/!same\(await realpath\(script\),script\)/);
 assert.ok(s.indexOf('const migration=await authenticateMigration()')<s.indexOf('const workerRoot=migration?.project??toolProject'));
 assert.match(s,/if\(!entered\|\|!isAbsolute\(project\)/);
 assert.match(s,/if\(!same\(project,expected.project\)\|\|version!==expected.version\)/);
});

test('migration execution requests bind shutdown and restart to exact reviewed releases and transaction',()=>{
 const previous={project:'C:\\ARS Original',version:'1.0.12',digest:'a'.repeat(64),serverDigest:'b'.repeat(64)};
 const candidate={project:'C:\\ARS State\\prepared-releases\\1.0.15',version:'1.0.15',digest:'c'.repeat(64),serverDigest:'d'.repeat(64)};
 const id='e'.repeat(32),pair={previous,candidate};
 const shutdown={updateId:id,previous:previous.digest,candidate:candidate.digest,project:previous.project,version:previous.version,recover:false};
 assert.equal(assertMigrationExecutionRequest('shutdown',shutdown,pair),true);
 for(const patch of [{project:candidate.project},{version:'1.0.14'},{candidate:'f'.repeat(64)},{previous:'f'.repeat(64)},{recover:true},{updateId:'bad'}])assert.throws(()=>assertMigrationExecutionRequest('shutdown',{...shutdown,...patch},pair),/scope differs/);
 const recovery={...pair,recoveryId:id,transactionId:id};
 assert.equal(assertMigrationExecutionRequest('shutdown',{...shutdown,recover:true},recovery),true);
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',{...shutdown,recover:true,updateId:'f'.repeat(32)},recovery),/scope differs/);
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',shutdown,recovery),/scope differs/);
 for(const release of [previous,candidate]){
  const restart={...release,updateId:id};
  assert.equal(assertMigrationExecutionRequest('restart',restart,{...pair,transactionId:id}),true);
  assert.throws(()=>assertMigrationExecutionRequest('restart',restart,pair),/scope differs/);
  for(const patch of [{updateId:'f'.repeat(32)},{project:'C:\\Other'},{serverDigest:'f'.repeat(64)},{digest:'f'.repeat(64)},{version:'1.0.99'}])assert.throws(()=>assertMigrationExecutionRequest('restart',{...restart,...patch},recovery),/scope differs/);
 }
 assert.throws(()=>assertMigrationExecutionRequest('restart-cloud',{},recovery),/cannot mutate/);
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',shutdown,{}),/authenticated migration pair/);
});
test('native and JavaScript hosts independently bind migration lifecycle scope',()=>{
 const js=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 const ps=readFileSync(new URL('../scripts/windows-installed-update-native.ps1',import.meta.url),'utf8');
 for(const x of ['assertMigrationExecutionRequest(args[0]','migrationObservation?.candidateServerDigest','migrationTransactionId=args[1].updateId'])assert.ok(js.includes(x),x);
 for(const x of ['$request.previous -cne $originalRelease.digest','$request.candidate -cne $toolkit.digest','$request.updateId -cne $migrationTransactionId','$migrationReceipt.id -cne $migrationTransactionId'])assert.ok(ps.includes(x),x);
});
