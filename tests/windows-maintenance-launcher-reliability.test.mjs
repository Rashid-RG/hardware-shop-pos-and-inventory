import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8').replace(/\r\n/g,'\n');
test('maintenance shortcut uses explicit STA Windows PowerShell and checks process exit',()=>{
 const source=read('Maintenance-ARS-Distributor.vbs');
 assert.match(source,/System32\\WindowsPowerShell\\v1\.0\\powershell\.exe/);
 assert.match(source,/-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File/);
 assert.match(source,/, 0, True\)/);
 assert.match(source,/launchError <> 0 Or result <> 0/);
 assert.match(source,/MsgBox "Maintenance Center could not start or complete/);
});
test('maintenance initialization and imports are protected and its window lock is separate',()=>{
 const s=read('scripts/windows-maintenance-center.ps1');
 const start=s.indexOf('try {\n Add-Type -AssemblyName System.Windows.Forms');
 const imports=s.indexOf(". (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')");
 assert.ok(start>=0&&imports>start);
 assert.match(s,/Local\\ARSDistributorMaintenanceWindow/);
 assert.match(s,/\$maintenanceWindowMutex\.WaitOne\(0\)/);
 assert.match(s,/\$maintenanceWindowMutex\.ReleaseMutex\(\)/);
 assert.match(s,/\$maintenanceWindowMutex\.Dispose\(\)/);
 assert.match(s,/Maintenance Center is already open/);
 assert.match(s,/if \(Get-Command Write-ArsDesktopFailure/);
});
test('menu is created before summary probe and protected recovery routing remains',()=>{
 const s=read('scripts/windows-maintenance-center.ps1');
 assert.match(s,/\$form\.Add_Shown\(\{/);
 assert.match(s,/try \{\$summary\.Text=Get-ArsMaintenanceSummary\}/);
 assert.match(s,/installed-update-pending\.json/);
 assert.match(s,/show-windows-installed-recovery-review\.ps1/);
 assert.match(s,/show-windows-installed-update\.ps1/);
 assert.match(s,/show-windows-recovery-center\.ps1/);
 assert.match(s,/Assert-ArsPreActivationCancellation/);
});
