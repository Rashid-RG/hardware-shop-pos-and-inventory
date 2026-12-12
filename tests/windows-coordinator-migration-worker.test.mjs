import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../scripts/windows-installed-update-native.ps1',import.meta.url),'utf8');
test('replacement worker separates original lifecycle root from signed toolkit root',()=>{
 for(const value of ['$toolkitScripts=$PSScriptRoot','$toolProject=$RegisteredOriginalProject',"$lifecycleScripts=Join-Path $toolProject 'scripts'","Get-ArsRegisteredPermanentRuntime $toolProject $state","Review-ArsInstallationIdentity $toolProject $state","Get-ArsInstalledReleaseReview $toolkitProject $version 'candidate' $state"])assert.ok(src.includes(value),value);
 assert.ok(src.indexOf('$mutex.WaitOne(0)')<src.indexOf('Review-ArsInstallationIdentity $toolProject $state'));
 assert.ok(src.indexOf('$toolkit.digest -cne $MigrationToolkitDigest')<src.indexOf('Send-NativeResult 0'));
});
test('migration worker denies all mutating lifecycle operations and unbound image creation',()=>{
 assert.ok(src.includes("$request.action -cnotin @('assert-mutex','assert-service','database-identity','release-review','compatibility-images')"));
 assert.match(src,/elseif \(\$MigrationReviewOnly\) \{\s+if \(\$request\.prepare -or/);
 assert.match(src,/Get-ArsCompatibilityImages \$request.previous \$request.candidate \$false \$state/);
 assert.match(src,/\$actual -cne \$executorDigest/);
});
test('regular original coordinator retains its existing dispatch and explicit mode',()=>{
 assert.match(src,/elseif \(\$RegisteredOriginalProject -or \$MigrationToolkitDigest\) \{throw/);
 assert.match(src,/Get-ArsCompatibilityImages \$request.previous \$request.candidate \$request.prepare \$state/);
 assert.match(src,/Assert-NativeHold \$request/);
 assert.match(src,/stop-local\.ps1'\) -DesktopLaunch -Maintenance -CoordinatorUpdateId/);
});

test('native worker has exactly one handshake, mutex owner and dispatch loop',()=>{
 for(const token of ['function Send-NativeResult(','Send-NativeResult 0','switch -CaseSensitive ($request.action)','$last=$request.id','$mutex.WaitOne(0)','$toolkit.digest -cne $MigrationToolkitDigest'])assert.equal(src.split(token).length-1,1,token);
 assert.ok(src.length<40000,'Unexpected native worker duplication');
});
