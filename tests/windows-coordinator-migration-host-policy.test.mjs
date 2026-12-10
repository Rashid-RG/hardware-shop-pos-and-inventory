import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {migrationReviewWorkerArguments,assertMigrationReviewRequest} from '../scripts/windows-coordinator-migration-host-policy.mjs';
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
test('migration worker launch independently authenticates candidate before spawning and retains original review root',()=>{
 const s=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 assert.match(s,/const migration=await authenticateMigration\(\)/);
 assert.match(s,/const workerRoot=migration\?\.project\?\?toolProject/);
 assert.match(s,/candidateVerified!==true/);
 assert.match(s,/migrationAllowed!==false/);
 assert.match(s,/activationAllowed!==false/);
 assert.match(s,/receive\(0,migration\?WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS:30000\)/);
 assert.match(s,/if\(migrationReview\)assertMigrationReviewRequest\(args\[0\],args\[1\]\)/);
 assert.match(s,/const script=join\(toolProject,'scripts','review-windows-installed-release.ps1'\)/);
});
