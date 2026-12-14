import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {managedTestVersion,managedTestPrevious,managedTestPreviousReceiptDigest,managedTestPreviousServerDigest,matchesManagedTest,assertManagedTest,readManagedTestPreviousReceipt} from '../scripts/windows-managed-test-transition-policy.mjs';
import {assertMigrationExecutionRequest} from '../scripts/windows-coordinator-migration-host-policy.mjs';
const read=n=>readFileSync(new URL('../scripts/'+n,import.meta.url),'utf8');
const previous={...managedTestPrevious,serverDigest:managedTestPreviousServerDigest,project:'C:\\managed\\1.0.29'},candidate={version:managedTestVersion,digest:'a'.repeat(64),serverDigest:'b'.repeat(64),project:'C:\\managed\\1.0.30'};
const id='c'.repeat(32);
test('managed transition fingerprint is limited to version and exact test identity',()=>{
 const reg='18ee81b1ffac3cf2c6aae928e0c1d9411573378fda1e8afd469357001541ac84',db='695081188a854dc364b51e971ebd219e5076ebfab7c87904c5bd558aebf011a6';
 assert.equal(managedTestVersion,'1.0.30');
 assert.equal(managedTestPrevious.version,'1.0.29');
 assert.equal(matchesManagedTest(managedTestVersion,reg,db),true);
 assert.equal(matchesManagedTest('1.0.29',reg,db),false);
 assert.equal(matchesManagedTest('1.0.31',reg,db),false);
 assert.equal(matchesManagedTest('1.0.20',reg,db),false);
 assert.equal(matchesManagedTest(managedTestVersion,'d'.repeat(64),db),false);
 assert.equal(matchesManagedTest(managedTestVersion,reg,'d'.repeat(64)),false);
 assert.throws(()=>assertManagedTest({}),/Scoped managed Windows test required/);
});
test('managed shutdown and restart permit only exact paired release and transaction',()=>{
 const args={updateId:id,previous:previous.digest,candidate:candidate.digest,project:previous.project,version:previous.version,recover:false};
 const scope={previous,candidate,managedTest:true,managedPreviousReceipt:previous};
 assert.equal(assertMigrationExecutionRequest('shutdown',args,scope),true);
 assert.equal(assertMigrationExecutionRequest('restart',{...candidate,updateId:id},{...scope,transactionId:id}),true);
 for(const changes of [{recover:true},{project:'C:\\else'},{candidate:'d'.repeat(64)}])assert.throws(()=>assertMigrationExecutionRequest('shutdown',{...args,...changes},scope));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{previous,candidate}));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{...scope,candidate:{...candidate,version:'1.0.28'}}));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{...scope,candidate:{...candidate,version:'1.0.29'}}));
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{...scope,previous:{...previous,version:'1.0.27'}}));
 // Matching fabricated server hashes in both arguments must not override
 // the exact owner-observed and independently verified previous release.
 const forged={...previous,serverDigest:'f'.repeat(64)};
 assert.throws(()=>assertMigrationExecutionRequest('shutdown',args,{...scope,previous:forged,managedPreviousReceipt:forged}));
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
 assert.match(entry,/const confirmation='INSTALL VERIFIED TEST UPDATE '\+managedTestVersion/);
 assert.match(entry,/if\(answer!==confirmation\)/);
 assert.match(entry,/await assertFreshCoordinatorPreflight\(loc\)/);
 assert.match(entry,/ready\.operationalReady===true&&ready\.businessTrafficAllowed===true/);
 assert.doesNotMatch(entry,/Remove-Item|DROP DATABASE|unlink\(/);
});

test('native worker and coordinator use the same exact managed previous release pins',()=>{
 const policy=read('windows-managed-test-transition-policy.ps1');
 const source=read('windows-installed-update-native.ps1');
 const candidate=/\$version -cne '([^']+)'/.exec(policy)?.[1];
 assert.equal(candidate,managedTestVersion);
 const block=policy.slice(policy.indexOf('function Get-ArsManagedTestPreviousPolicy'));
 const values=Object.fromEntries([...block.matchAll(/^\s*(version|digest|serverDigest|receiptDigest)='([^']+)'\s*$/gm)].map(m=>[m[1],m[2]]));
 assert.deepEqual(values,{...managedTestPrevious,serverDigest:managedTestPreviousServerDigest,receiptDigest:managedTestPreviousReceiptDigest});
 const worker=source.slice(source.indexOf('$previousPolicy=Get-ArsManagedTestPreviousPolicy'),source.indexOf('$executeMigration=$true',source.indexOf('$previousPolicy=Get-ArsManagedTestPreviousPolicy')));
 assert.match(worker,/\$previousProject=Join-Path .*?\$previousPolicy\.version/);
 assert.match(worker,/\$receiptHash -cne \$previousPolicy\.receiptDigest/);
 assert.match(worker,/Get-ArsInstalledReleaseReview \$previousProject \$previousPolicy\.version 'previous'/);
 assert.match(worker,/\$originalRelease\.digest -cne \$previousPolicy\.digest/);
 assert.match(worker,/\$originalRelease\.serverDigest -cne \$previousPolicy\.serverDigest/);
 assert.match(worker,/\$operational\.release\.version -cne \$previousPolicy\.version/);
 assert.doesNotMatch(worker,/'1\.0\.\d+'|'[a-f0-9]{64}'/);
 assert.match(read('windows-managed-test-transition-policy.mjs'),/saved\.digest!==managedTestPreviousReceiptDigest/);
});

test('owner-observed receipt is not replaceable by a locally manufactured record',()=>{
 const control=realpathSync(mkdtempSync(join(tmpdir(),'ars-transition-test-')));
 try {
  const receipt=join(control,'installed-operational-release.json');
  writeFileSync(receipt,JSON.stringify({schema:1,kind:'installed-cold-restart-authorization',id,journal:{phase:'completed'},release:{...previous},activationAllowed:false,protectedChildStopped:true,writerReclaimed:true}));
  assert.throws(()=>readManagedTestPreviousReceipt({control,state:control}),/Exact completed test receipt differs/);
 } finally {rmSync(control,{recursive:true,force:true});}
});
