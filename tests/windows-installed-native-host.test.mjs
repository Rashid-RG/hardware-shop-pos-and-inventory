import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createWindowsNativeHost,WINDOWS_RELEASE_REVIEW_TIMEOUT_MS} from '../scripts/windows-installed-native-host.mjs';
const script=readFileSync(new URL('../scripts/windows-installed-update-native.ps1',import.meta.url),'utf8');
test('Windows native host holds the existing launcher mutex and uses only managed lifecycle entry points',()=>{
 assert.match(script,/Local\\ARSDistributorPOSLauncher/);
 assert.match(script,/\$mutex\.WaitOne\(0\)/);assert.match(script,/\$mutex\.ReleaseMutex\(\)/);
 assert.match(script,/Assert-NativeHold \$request/);assert.match(script,/Assert-ArsInstalledLifecycleStopped/);
 assert.match(script,/stop-local\.ps1'\) -DesktopLaunch -Maintenance -CoordinatorUpdateId/);
 assert.match(script,/start-local\.ps1'\) -DesktopLaunch/);
 assert.match(script,/verify-installed-release-readiness\.mjs/);
 assert.doesNotMatch(script,/Stop-Process|docker\s+(stop|rm)|Invoke-Expression/);
});
test('native host is not available on unsupported platforms or arbitrary relative paths',()=>{
 assert.throws(()=>createWindowsNativeHost({loc:{platform:'linux'},toolProject:'/fixture'}),/Installed Windows/);
 assert.throws(()=>createWindowsNativeHost({loc:{platform:'win32'},toolProject:'relative'}),/Installed Windows/);
});

test('long release integrity review does not occupy the native mutex RPC queue',()=>{
 const host=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../scripts/review-windows-installed-release.ps1',import.meta.url),'utf8');
 assert.match(host,/return reviewRelease\(project,version,role\)/);
 assert.doesNotMatch(host,/return call\('release-review'/);
 assert.match(host,/Native mutex lost during release review/);
 assert.match(worker,/Get-ArsInstalledReleaseReview/);
 assert.doesNotMatch(worker,/Stop-Process|Start-Process|Restore|Remove-Item|ReleaseMutex/);
});

test('native full-tree review allows slow installed disks while retaining a hard deadline and fail-closed review',()=>{
 const host=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 const review=host.slice(host.indexOf('async function reviewRelease('),host.indexOf('async function start('));
 assert.equal(WINDOWS_RELEASE_REVIEW_TIMEOUT_MS,1200000);
 assert.ok(WINDOWS_RELEASE_REVIEW_TIMEOUT_MS>306950);
 assert.match(review,/setTimeout\(\(\)=>abortReview\('timeout'\),WINDOWS_RELEASE_REVIEW_TIMEOUT_MS\)/);
 assert.match(review,/failure=reason;child\.kill\(\)/);
 assert.match(review,/bytes>65536/);
 assert.match(review,/failure==='timeout'.*ARS-REVIEW-TIMEOUT/);
 assert.match(review,/failure==='output-limit'.*ARS-REVIEW-OUTPUT-LIMIT/);
 assert.match(review,/if\(code!==0\|\|signal\).*ARS-REVIEW-FAILED/);
 assert.match(review,/JSON\.parse/);
 assert.equal((review.match(/call\('assert-mutex'\)/g)||[]).length,2);
});

test('native handshake progress is observational and cleanup cannot force-kill after handshake',()=>{
 const host=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 const probe=readFileSync(new URL('../scripts/probe-windows-scoped-native-initialization.mjs',import.meta.url),'utf8');
 assert.ok(host.indexOf("report('authenticating-signed-migration-toolkit')")<host.indexOf('await authenticateMigration()'));
 assert.match(host,/initializing:!handshakeAccepted/);
 assert.match(host,/handshakeAccepted=true/);
 assert.match(probe,/native\.assertMutex\(\)/);
 assert.doesNotMatch(probe,/orchestrateInstalledUpdate|ensureMaintenanceShutdown|restartAndVerify|prepareCompatibilityImages/);
 assert.match(probe,/activationAllowed:false,migrationAllowed:false/);
});
