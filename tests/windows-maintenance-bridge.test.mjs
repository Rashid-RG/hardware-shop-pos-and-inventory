import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('native desktop exposes Maintenance Center only in its main window',()=>{
 const s=read('scripts/windows-desktop-host.cs');
 // The popup branch contains only the document WebView; the mutually exclusive
 // main branch owns the single native menu and reserves its own layout row.
 const layout=s.slice(s.indexOf('view.Dock = DockStyle.Fill;'),s.indexOf('if (!popup) Shown +='));
 assert.match(layout,/if \(popup\) \{\s*Controls.Add\(view\);\s*\} else \{[\s\S]*?var menu = new MenuStrip/);
 assert.equal((s.match(/new MenuStrip\b/g)||[]).length,1);
 assert.equal((s.match(/new ToolStripMenuItem\("Maintenance Center"\)/g)||[]).length,1);
 assert.match(layout,/layout.Controls.Add\(menu, 0, 0\)/);
 assert.match(layout,/layout.Controls.Add\(view, 0, 1\)/);
 assert.match(layout,/Controls.Add\(layout\)/);
 assert.match(layout,/MainMenuStrip = menu/);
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
