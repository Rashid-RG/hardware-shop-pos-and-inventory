import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('same-boot restart requires drained receipt and independent database exclusion',()=>{
 const source=read('scripts/windows-desktop-restart-review.ps1');
 assert.match(source,/\$review\.phase -cne 'drained'/);
 assert.match(source,/Get-CimInstance -ClassName Win32_Process/);
 assert.match(source,/Get-NetTCPConnection -State Listen/);
 assert.match(source,/windows-desktop-restart-review\.mjs/);
 assert.match(source,/\$review\.databaseVerified -ne \$true/);
 assert.match(source,/Assert-ArsPreviousDesktopBoot \$record \$boot/);
 assert.match(source,/Resolve-ArsPlainNodeExecutable/);
 const gate=source.indexOf("$review.phase -cne 'drained'");
 assert.ok(gate>=0&&source.indexOf('[IO.File]::Move($recordPath,$archive)')>gate);
});
test('incident shutdown still requires receipt before protected recovery diagnostics',()=>{
 const source=read('scripts/show-windows-recovery-center.ps1');
 const handler=source.slice(source.indexOf('$drain.Add_Click({'),source.indexOf('$freshBackup=New-Object'));
 const prepare=handler.indexOf('Invoke-ArsIdleRecoveryPreparation');
 assert.ok(prepare>0);
 const checks=handler.slice(0,prepare);
 assert.ok(checks.includes("if ($retained.state -cne 'retained-drain-verified' -or $retained.startupAllowed -ne $false -or $retained.recoveryAllowed -ne $false -or $retained.operationalReady -ne $false) {throw 'Retained shutdown not verified.'}"));
 assert.ok(checks.includes("if ($null -eq $result) {$status.Text='Session shutdown cancelled.';return}"));
 assert.ok(checks.includes("if ($result.state -cne 'incident-session-drained' -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Session drain unavailable.'}"));
 assert.ok(!checks.includes('$refresh.PerformClick()'));
 assert.ok(source.includes("function Invoke-ArsIdleRecoveryPreparation {"));
 assert.ok(source.includes("'windows-idle-recovery-preparation-entry.mjs'"));
});
