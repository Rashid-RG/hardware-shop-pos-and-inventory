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

test('updated maintenance presentation retains original as the privileged operations root',()=>{
 const s=read('scripts/windows-maintenance-center.ps1');
 assert.match(s,/param\(\[string\]\$RegisteredOriginalProject=''\)/);
 assert.match(s,/Get-ArsRegisteredPermanentRuntime \$RegisteredOriginalProject \$state/);
 assert.match(s,/\$root=\$RegisteredOriginalProject/);
 assert.match(s,/\$operationScripts=Join-Path \$root 'scripts'/);
 const body=s.slice(s.indexOf("$title='RS Nextward"));
 const selectedImports=[...body.matchAll(/Join-Path \$PSScriptRoot '([^']+)'/g)].map(m=>m[1]);
 assert.deepEqual(selectedImports,['windows-fresh-permanent-runtime.ps1','windows-setup-ui.ps1','windows-maintenance-viewport.ps1','show-windows-installed-update.ps1']);
 for(const name of ['show-windows-installed-update.ps1','show-windows-installed-recovery-review.ps1','show-windows-recovery-center.ps1','start-local.ps1','cancel-windows-maintenance.ps1','windows-protected-repair-execution-entry.mjs']){
  assert.ok(body.includes("Join-Path $operationScripts '"+name+"'"),name);
 }
});
test('selected maintenance presentation is chosen only after original trust and exact signed release checks',()=>{
 const s=read('scripts/open-windows-registered-maintenance.ps1');
 const original=s.indexOf('Review-ArsInstallationIdentity $original $state');
 const fallback=s.indexOf('$launchEntry=$entry');
 const resolver=s.indexOf("Join-Path $original 'scripts\\resolve-installed-operational-release.mjs'");
 const review=s.indexOf("Get-ArsInstalledReleaseReview $selected.project $selected.version 'candidate' $state");
 const contract=s.indexOf('# Compatibility contract v1: newer presentation, original registered operations.');
 const reobserve=s.indexOf('$again=$output|ConvertFrom-Json');
 const choose=s.indexOf('$launchEntry=$candidateEntry');
 const launch=s.indexOf('[Diagnostics.Process]::Start($info)');
 assert.ok(original>=0&&fallback>original&&resolver>fallback&&review>resolver&&contract>review&&reobserve>contract&&choose>reobserve&&launch>choose);
 assert.match(s,/\$review\.digest -cne \$receipt\.release\.digest/);
 assert.match(s,/\$review\.serverDigest -cne \$selected\.serverDigest/);
 assert.match(s,/\$selected\.project -ine \$bridgeProject/);
 assert.match(s,/\$selected\.runtime -ine \$runtime/);
 assert.match(s,/Maintenance entry changed before launch/);
 assert.match(s,/\$launchArguments=' -RegisteredOriginalProject "'\+\$original\+'"'/);
 assert.equal((s.match(/\[Diagnostics\.Process\]::Start\(\$info\)/g)||[]).length,1);
});

test('compatibility initialization is inside the maintenance window guard and all presentation inputs are rechecked',()=>{
 const menu=read('scripts/windows-maintenance-center.ps1');
 const guard=menu.indexOf('$maintenanceWindowMutex.WaitOne(0)');
 const origin=menu.indexOf('if ($RegisteredOriginalProject) {');
 const bind=menu.indexOf('Get-ArsRegisteredPermanentRuntime $RegisteredOriginalProject $state');
 const imports=menu.indexOf(". (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')");
 assert.ok(guard>=0&&origin>guard&&bind>origin&&imports>bind);
 const bridge=read('scripts/open-windows-registered-maintenance.ps1');
 assert.match(bridge,/@\('windows-maintenance-center\.ps1','windows-setup-ui\.ps1','windows-maintenance-viewport\.ps1','windows-fresh-permanent-runtime\.ps1','windows-runtime-paths\.ps1','windows-setup-destination\.ps1','show-windows-installed-update\.ps1'\)/);
 assert.equal((bridge.match(/foreach \(\$name in \$presentationProof\.Keys\)/g)||[]).length,2);
 assert.equal((bridge.match(/-cne \$presentationProof\[\$name\]/g)||[]).length,2);
});

test('updated update dialog retains original verified status, preparation and coordinator',()=>{
 const menu=read('scripts/windows-maintenance-center.ps1');
 assert.match(menu,/Join-Path \$PSScriptRoot 'show-windows-installed-update\.ps1'\) -RegisteredOriginalProject \$root/);
 const update=read('scripts/show-windows-installed-update.ps1');
 const binding=update.indexOf('Get-ArsRegisteredPermanentRuntime $RegisteredOriginalProject $state');
 const entry=update.indexOf("Join-Path $operationScripts 'installed-coordinator-entry.mjs'");
 assert.ok(binding>=0&&entry>binding);
 for(const name of ['windows-update-status.mjs','windows-prepare-offered-update.mjs','installed-coordinator-entry.mjs']){
  assert.ok(update.includes("Join-Path $operationScripts '"+name+"'"));
  assert.ok(!update.includes("Join-Path $PSScriptRoot '"+name+"'"));
 }
 assert.match(update,/\$cap\.installationEnabled -ne \$true/);
 assert.match(update,/--confirmation "INSTALL VERIFIED UPDATE"/);
});

test('1.1.22 owner dialog requires a held session and independent original verifier without using the normal launcher',()=>{
 const bridge=read('scripts/open-windows-registered-maintenance.ps1');
 const route=bridge.slice(bridge.indexOf('$held112='),bridge.indexOf('} elseif ($bridgeProject -ine $original)'));
 assert.match(route,/\$OwnerReview -and -not \$held112/);
 assert.match(route,/prepared-releases\\1\.1\.22/);
 assert.match(route,/\.ars-writer-loss\.json/);
 assert.match(route,/Join-Path \$original 'scripts\\windows-installed-release-review\.ps1'/);
 assert.match(route,/\$terminal\.journal\.phase -cne 'completed'/);
 assert.match(route,/\$pointer,\$terminal\.release,\$ownerProof/);
 const files=route.indexOf("scripts\\windows-owner-review.ps1','scripts\\windows-owner-entry.mjs");
 const verify=route.indexOf("Get-ArsInstalledReleaseReview $bridgeProject '1.1.22' 'candidate'");
 const again=route.indexOf('Owner review changed.');
 const launch=route.indexOf('$launchEntry=Join-Path $bridgeProject');
 assert.ok(files>0&&verify>files&&again>verify&&launch>again);
 assert.doesNotMatch(route,/resolve-installed-operational-release|start-local|retry-normal-start|Start-Process/);
});
