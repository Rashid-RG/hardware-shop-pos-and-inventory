import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {managedTestVersion,managedTestPrevious,matchesManagedTest,assertManagedTest} from '../scripts/windows-managed-test-transition-policy.mjs';
import {assertMigrationExecutionRequest} from '../scripts/windows-coordinator-migration-host-policy.mjs';
const read=n=>readFileSync(new URL('../scripts/'+n,import.meta.url),'utf8');
const previous={...managedTestPrevious,serverDigest:'e'.repeat(64),project:'C:\\managed\\1.0.21'},candidate={version:managedTestVersion,digest:'a'.repeat(64),serverDigest:'b'.repeat(64),project:'C:\\managed\\1.0.22'};
const id='c'.repeat(32);
test('managed transition fingerprint is limited to version and exact test identity',()=>{
 const reg='18ee81b1ffac3cf2c6aae928e0c1d9411573378fda1e8afd469357001541ac84',db='695081188a854dc364b51e971ebd219e5076ebfab7c87904c5bd558aebf011a6';
 assert.equal(matchesManagedTest(managedTestVersion,reg,db),true);
 assert.equal(matchesManagedTest('1.0.20',reg,db),false);
 assert.equal(matchesManagedTest(managedTestVersion,'d'.repeat(64),db),false);
 assert.throws(()=>assertManagedTest({}),/Scoped managed Windows test required/);
});
test('managed shutdown and restart permit only exact paired release and transaction',()=>{
 const args={updateId:id,previous:previous.digest,candidate:candidate.digest,project:previous.project,version:previous.version,recover:false};
 const scope={previous,candidate,managedTest:true,managedPreviousReceipt:previous};
 assert.equal(assertMigrationExecutionRequest('shutdown',args,scope),true);
 assert.equal(assertMigrationExecutionRequest('restart',{...candidate,updateId:id},{...scope,transactionId:id}),true);
 for(const changes of [{recover:true},{project:'C:\\else'},{candidate:'d'.repeat(64)}])assert.throws(()=>assertMigrationExecutionRequest('shutdown',{...args,...changes},scope));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{previous,candidate}));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{...scope,candidate:{...candidate,version:'1.0.23'}}));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{...scope,previous:{...previous,serverDigest:'d'.repeat(64)}}));
 assert.throws(()=>assertMigrationExecutionRequest('restart',{...candidate,updateId:'f'.repeat(32)},{...scope,transactionId:id}));
 assert.throws(()=>assertMigrationExecutionRequest('restart-cloud',{},scope));
});
test('signed worker rechecks retained test scope; ordinary update path stays separate',()=>{
 const host=read('windows-installed-native-host.mjs'),worker=read('windows-installed-update-native.ps1'),entry=read('windows-managed-test-transition.mjs');
 assert.match(host,/const migration=await authenticateMigration\(\)/);
 assert.match(host,/const workerRoot=migration\?\.project\?\?toolProject/);
 assert.match(host,/Signed test toolkit review differs/);
 assert.match(worker,/Exact completed test selection required/);
 assert.match(worker,/ManagedTestTransition\) \{Assert-ArsManagedTestTransition\}/);
 assert.match(worker,/Managed test compatibility pair differs/);
 assert.match(entry,/correctedToolkit:candidate/);
 assert.ok(entry.indexOf('rl.question')<entry.indexOf('await orchestrateInstalledUpdate'));
 assert.doesNotMatch(entry,/Remove-Item|DROP DATABASE|unlink\(/);
});
