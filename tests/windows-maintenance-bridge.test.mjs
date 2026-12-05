import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('native desktop exposes Maintenance Center only in its main window',()=>{
 const s=read('scripts/windows-desktop-host.cs');
 assert.match(s,/if \(!popup\) \{\s+var menu = new MenuStrip/);
 assert.match(s,/new ToolStripMenuItem\("Maintenance Center"\)/);
 assert.match(s,/maintenance\.Click \+= delegate \{ OpenMaintenanceCenter\(\); \}/);
 assert.match(s,/open-windows-registered-maintenance\.ps1/);
 assert.match(s,/if \(closing \|\| windowsSessionEnding \|\| boundServerExited\) return/);
 assert.doesNotMatch(s,/maintenanceWindow\.Kill\(/);
});
test('bridge uses verified original toolkit and retains original registration',()=>{
 const s=read('scripts/open-windows-registered-maintenance.ps1');
 assert.match(s,/Get-ArsRegisteredPermanentRuntime \$original \$state/);
 assert.match(s,/Review-ArsInstallationIdentity \$original \$state/);
 assert.match(s,/\$manifest\.PSObject\.Properties\['scripts\/windows-maintenance-center\.ps1'\]/);
 assert.ok(s.indexOf('Review-ArsInstallationIdentity')<s.indexOf('[Diagnostics.Process]::Start($info)'));
 assert.match(s,/\$info\.WorkingDirectory=\$original/);
 assert.match(s,/EnvironmentVariables\.Remove\('ARS_RUNTIME_ROOT'\)/);
 assert.doesNotMatch(s,/(Remove-Item|Move-Item|Copy-Item|Set-Content|Stop-Process|docker\s)/i);
});
