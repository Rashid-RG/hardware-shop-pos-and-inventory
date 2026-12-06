import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createWindowsNativeHost} from '../scripts/windows-installed-native-host.mjs';
const script=readFileSync(new URL('../scripts/windows-installed-update-native.ps1',import.meta.url),'utf8');
test('Windows native host holds the existing launcher mutex and uses only managed lifecycle entry points',()=>{
 assert.match(script,/Local\\ARSDistributorPOSLauncher/);
 assert.match(script,/\$mutex\.WaitOne\(0\)/);assert.match(script,/\$mutex\.ReleaseMutex\(\)/);
 assert.match(script,/Assert-NativeHold \$request/);assert.match(script,/Assert-ArsInstalledLifecycleStopped/);
 assert.match(script,/scripts\/stop-local\.ps1'\) -DesktopLaunch -Maintenance/);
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
