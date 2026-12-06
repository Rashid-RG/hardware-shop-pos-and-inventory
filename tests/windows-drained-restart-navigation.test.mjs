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
test('incident shutdown still requires receipt before refreshing diagnostics',()=>{
 const source=read('scripts/show-windows-recovery-center.ps1');
 const verify=source.indexOf("$result.state -cne 'incident-session-drained'");
 assert.ok(verify>=0&&source.indexOf('$refresh.PerformClick()',verify)>verify);
});
