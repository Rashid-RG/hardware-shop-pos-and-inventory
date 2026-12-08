import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,readdir,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readWindowsUpdateStatus} from '../scripts/windows-update-status.mjs';
test('native status reports unconfigured feed distinctly and does not create configuration or enable activation',async()=>{
 const dir=await realpath(await mkdtemp(join(tmpdir(),'ars-update-status-')));
 try{
  await writeFile(join(dir,'package.json'),'{"version":"1.0.0"}');
  const check=async(state,project,platform,version)=>{assert.equal(state,dir);assert.equal(project,dir);assert.equal(platform,'windows');assert.equal(version,'1.0.0');return {state:'unconfigured',configurationIssue:'missing-feed',installationEnabled:true};};
  assert.deepEqual(await readWindowsUpdateStatus({state:dir,project:dir,check}),{schema:1,type:'windows-update-status',installedVersion:'1.0.0',installationEnabled:false,state:'unconfigured',configurationIssue:'missing-feed'});
  assert.deepEqual(await readdir(dir),['package.json']);
  const read=async result=>readWindowsUpdateStatus({state:dir,project:dir,check:async()=>result});
  assert.equal((await read({state:'available',version:'1.0.1'})).version,'1.0.1');
  assert.equal((await read({state:'available',version:'1.0.0'})).state,'unavailable');
  assert.equal((await read({state:'current'})).state,'current');
  assert.equal((await readWindowsUpdateStatus({state:dir,project:dir,check:async()=>{throw Error('fixture');}})).state,'unavailable');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('direct maintenance menu retains interruption review ahead of ordinary actions and explicit shutdown consent',async()=>{
 const menu=await readFile(new URL('../scripts/windows-maintenance-center.ps1',import.meta.url),'utf8');
 assert.match(menu,/function Show-ArsMaintenanceMenu/);
 for(const id of ['update','recovery','shutdown','uninstall','repair-review','repair-new','repair-test','repair-backup'])assert.ok(menu.includes("id='"+id+"'"));
 const flow=menu.slice(menu.indexOf('while ($true)'));
 assert.ok(flow.indexOf('installed-update-pending.json')<flow.indexOf('$action=Show-ArsMaintenanceMenu'));
 assert.ok(flow.indexOf('if ($interruption)')<flow.indexOf('$action=Show-ArsMaintenanceMenu'));
 assert.match(flow,/if \(\$action -ceq 'shutdown'\) \{\s+if \(\[Windows.Forms.MessageBox\]::Show/);
 assert.match(flow,/if \(\$action -cne 'repair-new'\) \{continue\}/);
 const stoppedMenu=menu.slice(menu.indexOf('if ($Stopped)'),menu.indexOf('for ($i=0;'));
 for(const id of ['backup','cancel-preparation','repair-review','repair-new','repair-test','repair-backup'])assert.ok(stoppedMenu.includes("id='"+id+"'"));
 assert.match(flow,/if \(\$ordinary\) \{\s+\$action=Show-ArsMaintenanceMenu -Stopped/);
 assert.match(flow,/if \(\$ordinary -and \(Test-Path -LiteralPath \$planFile\)\) \{[\s\S]*?windows-protected-repair-review-entry\.mjs/);
 const ui=await readFile(new URL('../scripts/show-windows-installed-update.ps1',import.meta.url),'utf8');
 assert.ok(ui.indexOf('windows-update-status.mjs')<ui.indexOf('--capabilities'));
 assert.match(ui,/if \(-not \$status.installationEnabled\)[\s\S]*?return/);
 assert.match(ui,/No live installation was requested/);
});

test('native update menu offers only the verified newer release, not retained rollback folders',async()=>{
 const ui=await readFile(new URL('../scripts/show-windows-installed-update.ps1',import.meta.url),'utf8');
 assert.match(ui,/\$status.state -cne 'available'/);
 assert.match(ui,/\[version\]\$status.version -le \[version\]\$status.installedVersion/);
 assert.match(ui,/\$version=\[string\]\$status.version/);
 assert.match(ui,/\$prepared.result.version -cne \$version -or \$prepared.result.prepared -ne \$true -or \$prepared.result.activationAllowed -ne \$false -or \$prepared.result.operationalReady -ne \$false/);
 assert.match(ui,/\$latest.state -cne 'available' -or \$latest.version -cne \$version -or \$latest.installedVersion -cne \$status.installedVersion/);
 assert.match(ui,/--install '\+\$version\+' --confirmation "INSTALL VERIFIED UPDATE"/);
 const entry=await readFile(new URL('../scripts/windows-prepare-offered-update.mjs',import.meta.url),'utf8');
 assert.match(entry,/result\[key\]=await plain\(parent\)&&await plain\(join\(parent,v\)\)/);
 const prep=await readFile(new URL('../scripts/windows-offered-update-preparation.mjs',import.meta.url),'utf8');
 assert.match(prep,/s.state!=='available'\|\|s.version!==version/);
 assert.match(prep,/if\(i<0\|\|b\[i\]<=a\[i\]\)throw Error/);
 assert.match(prep,/const existing=await inventory\(version\)/);
 assert.match(prep,/if\(\(await check\(\)\)!==current\|\|!\(await inventory\(version\)\).prepared\)throw Error/);
});

test('Windows maintenance and update use single validated Node executable and explicit STA launch',async()=>{
 const source=await readFile(new URL('../scripts/windows-setup-destination.ps1',import.meta.url),'utf8');
 const resolver=source.slice(source.indexOf('function Resolve-ArsPlainNodeExecutable'));
 assert.match(resolver,/Get-Command node\.exe -CommandType Application -All/);
 assert.match(resolver,/foreach \(\$candidate in \$candidates\)/);
 assert.ok(resolver.indexOf('Assert-ArsPlainPath $path')<resolver.indexOf('return $path'));
 assert.match(resolver,/FileMajorPart -eq 22 -and \$version.FileMinorPart -ge 12/);
 assert.match(resolver,/FileMajorPart -eq 24/);
 assert.match(resolver,/throw 'No supported non-linked Node/);
 for(const name of ['show-windows-installed-update.ps1','show-windows-installed-recovery-review.ps1','windows-maintenance-center.ps1']){
  const script=await readFile(new URL('../scripts/'+name,import.meta.url),'utf8');
  assert.match(script,/Resolve-ArsPlainNodeExecutable/);
  assert.doesNotMatch(script,/Get-Command node\.exe -CommandType Application/);
 }
 const launcher=await readFile(new URL('../Maintenance-ARS-Distributor.vbs',import.meta.url),'utf8');
 assert.match(launcher,/-NoProfile -STA/);
 assert.match(launcher,/result = shell.Run\([^\r\n]+, 0, True\)\r?\nlaunchError = Err.Number\r?\nErr.Clear\r?\nIf launchError <> 0 Or result <> 0 Then/);
 assert.match(launcher,/MsgBox/);
});

test('desktop startup and database recovery resolve validated Node and retain safe diagnostic identifiers',async()=>{
 const startup=await readFile(new URL('../scripts/start-local.ps1',import.meta.url),'utf8');
 assert.match(startup,/if \(\$DesktopLaunch\) \{\$arsNode=Resolve-ArsPlainNodeExecutable\}/);
 assert.match(startup,/Start-Process -FilePath \$arsNode/);
 const recovery=await readFile(new URL('../scripts/show-windows-recovery-center.ps1',import.meta.url),'utf8');
 assert.match(recovery,/Resolve-ArsPlainNodeExecutable/);
 assert.doesNotMatch(recovery,/Get-Command node\.exe/);
 const helper=await readFile(new URL('../scripts/windows-setup-destination.ps1',import.meta.url),'utf8');
 const log=helper.slice(helper.indexOf('function Write-ArsDesktopFailure'));
 assert.match(log,/Assert-ArsPlainPath \$state/);
 assert.match(log,/FileMode\]::CreateNew/);
 assert.doesNotMatch(log,/Exception\.Message|Get-Content|New-Item/);
});

test('fresh setup provisions only explicit approved feed and retains offline completion',async()=>{
 const setup=await readFile(new URL('../scripts/setup-wizard.ps1',import.meta.url),'utf8');
 const provision=setup.slice(setup.indexOf("$feedSummary='Software updates are not configured"));
 assert.match(provision,/ApprovedFeedVersion/);
 assert.match(provision,/ApprovedFeedCommit/);
 assert.match(provision,/PROVISION VERIFIED WINDOWS FEED/);
 assert.match(provision,/receipt.activationAllowed -ne \$false/);
 assert.match(provision,/Offline billing remains available/);
 assert.ok(setup.indexOf("Write-ArsSetupCheckpoint 'completed'")<setup.indexOf("$feedSummary='Software updates are not configured"));
});

test('setup completion flow occurs once and approval patterns are intact',async()=>{
 const setup=await readFile(new URL('../scripts/setup-wizard.ps1',import.meta.url),'utf8');
 assert.equal(setup.split("Set-ArsProgress 5 'Setup steps completed.'").length,2);
 assert.equal(setup.split("if (Show-ArsSetupPage 'Installation completed'").length,2);
 assert.ok(setup.includes("^[a-f0-9]{40}$'"));
 assert.match(setup,/\$ApprovedFeedVersion -cmatch '[^'\n]+' -and \$ApprovedFeedCommit -cmatch '[^'\n]+'/);
});

test('normal setup binds automatic feed provisioning to its own verified package identity',async()=>{
 const setup=await readFile(new URL('../scripts/setup-wizard.ps1',import.meta.url),'utf8');
 assert.match(setup,/releasePath=Join-Path \$root 'PILOT-RELEASE.json'/);
 assert.match(setup,/Assert-ArsPlainPath \$releasePath/);
 assert.match(setup,/\$ApprovedFeedVersion=\[string\]\$package.version/);
 assert.match(setup,/\$ApprovedFeedCommit=\[string\]\$release.commit/);
 assert.match(setup,/\$release.liveUpdatesApproved -ne \$false/);
 assert.match(setup,/\$ApprovedWindowsOnlyFeed=\$true/);
});

test('native update confirmation names the exact version and failures show bounded stage and code',async()=>{
 const ui=await readFile(new URL('../scripts/show-windows-installed-update.ps1',import.meta.url),'utf8');
 const entry=await readFile(new URL('../scripts/installed-coordinator-entry.mjs',import.meta.url),'utf8');
 assert.match(ui,/Install ARS Distributors \$\{version\}\?/);
 assert.match(ui,/\$event\.code -cin @\('ARS-REVIEW-TIMEOUT'/);
 assert.match(ui,/\$event\.stage -cin @\('initialization'/);
 assert.match(ui,/Support reference: '\+\$script:arsUpdateFailure\.code/);
 assert.match(ui,/Review retained maintenance evidence before restarting/i);
 assert.match(entry,/lastStage=event\.stage/);
 assert.match(entry,/knownCodes\.includes\(error\?\.code\)/);
 assert.match(entry,/stage:lastStage,code,message:/);
 assert.doesNotMatch(entry,/message:error\.message|stack:error\.stack/);
});

test('native preparation failure displays an allowlisted support reference without claiming installation began',async()=>{
 const ui=await readFile(new URL('../scripts/show-windows-installed-update.ps1',import.meta.url),'utf8');
 const cli=await readFile(new URL('../scripts/windows-prepare-offered-update.mjs',import.meta.url),'utf8');
 assert.match(ui,/ARS-PREP-DEPENDENCIES/);
 assert.match(ui,/preparation-prerequisites/);
 assert.ok(ui.indexOf('$script:arsUpdateFailure=$prepared.failure')<ui.indexOf('$installationStarted=$true'));
 assert.match(ui,/No live installation was requested/);
 assert.match(ui,/if \(\$script:arsUpdateFailure\)/);
 assert.match(cli,/stage:lastStage,code:preparationFailureCode\(error\)/);
 assert.doesNotMatch(cli,/message:error\.message|stack:error\.stack/);
});

test('ordinary setup configures local discovery without archive download or release approval',async()=>{
 const setup=await readFile(new URL('../scripts/setup-wizard.ps1',import.meta.url),'utf8');
 const start=setup.indexOf('if ($implicitFeedIdentity) {');
 const end=setup.indexOf('# Explicit publication approval still requires',start);
 assert.ok(start>0&&end>start);
 const discovery=setup.slice(start,end);
 assert.match(discovery,/--configure-discovery/);
 assert.match(discovery,/receipt.publicationVerified -ne \$false/);
 assert.match(discovery,/receipt.archivesVerified -ne \$false/);
 assert.match(discovery,/receipt.activationAllowed -ne \$false/);
 assert.doesNotMatch(discovery,/PROVISION VERIFIED WINDOWS FEED|MessageBox/);
 const monitor=await readFile(new URL('../scripts/desktop-update-monitor.mjs',import.meta.url),'utf8');
 assert.match(monitor,/connectOfficial&&platform==='windows'&&inspected.issue==='missing-feed'/);
 const server=await readFile(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(server,/connectOfficial:platform==='windows'&&!!desktopCheckpoint/);
});

test('repair menu lists managed evidence without approving or applying it',async()=>{
 const menu=await readFile(new URL('../scripts/windows-maintenance-center.ps1',import.meta.url),'utf8');
 const selection=menu.slice(menu.indexOf('function Select-ArsManagedRepairFolder'),menu.indexOf('function Invoke-ArsProtectedRepairAction'));
 assert.match(selection,/Get-ChildItem -LiteralPath \$parent -Directory/);
 assert.match(selection,/ReparsePoint/);
 assert.match(selection,/Assert-ArsAdapterPlainPath \$selected/);
 assert.match(selection,/\$choose.Enabled=\$false/);
 assert.doesNotMatch(selection,/Start-Process|Remove-Item|Invoke-ArsRepairRehearsal|Review-ArsRepairBackup|Stage-ArsRepairBuild/);
 for(const purpose of ['review','test','backup','recovery'])assert.ok(menu.includes("Select-ArsManagedRepairFolder '"+purpose+"'"));
 assert.match(menu,/Get-ArsRepairReadiness \$root \$folder/);
 assert.match(menu,/Invoke-ArsRepairRehearsal \$root \$repairFolder/);
 assert.match(menu,/Review-ArsRepairBackup \$root \$repairFolder/);
 assert.match(menu,/if \(-not \$policy.enabled\)/);
});
