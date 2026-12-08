import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../scripts/'+name,import.meta.url),'utf8');
test('offline media never selects online prerequisite fallback',()=>{
 const setup=read('setup-wizard.ps1'), prereq=read('windows-prerequisites.ps1'), stage=read('windows-setup-stage.ps1');
 assert.match(setup,/\$hasOfflineNpm -ne \$hasOfflinePostgres/);
 assert.match(setup,/\$script:arsOfflineOnly=\$offlineEdition/);
 assert.match(setup,/elseif \(\$script:arsOfflineOnly\) \{\s+throw 'Offline setup needs Microsoft WebView2/);
 assert.match(prereq,/\$script:arsOfflineOnly -and .*offlineNode.*offlineDocker/);
 assert.match(stage,/\$script:arsOfflineOnly -and \$stage -in @\('prerequisite-node','prerequisite-docker','prerequisite-webview'\)/);
 assert.match(stage,/npm\.cmd ci --include=dev --offline --no-audit --no-fund/);
 assert.match(stage,/--pull never/);
});
test('internal offline packaging includes checked standalone WebView2 media and retains local authorization',()=>{
 const packaging=read('package-windows-supervisor.ps1'), wrapper=read('package-windows-internal-offline.ps1'),webview=read('windows-offline-webview.ps1');
 assert.match(wrapper,/-InternalWebViewPayload \$WebViewPayload/);
 assert.match(packaging,/Get-ArsOfflineWebViewInstaller \$InternalWebViewPayload/);
 assert.match(packaging,/Get-ArsOfflineWebViewInstaller \$temp/);
 assert.match(packaging,/\$runtimeFiles\+=@\(.*webview2-standalone-windows-x64\.exe.*webview2-standalone-windows-x64\.sha256/);
 assert.match(webview,/Get-AuthenticodeSignature/);
 assert.match(webview,/Microsoft Corporation/);
 assert.match(webview,/Length -lt 40MB/);
 assert.match(webview,/Get-FileHash/);
 assert.match(wrapper,/ConfirmAuthorizedInternalUse/);
});

test('existing installation setup offers recovery navigation but cannot enter fresh installation',()=>{
 const setup=read('setup-wizard.ps1');
 const start=setup.indexOf('if (-not $recovery) {');
 const end=setup.indexOf('$terms=Get-Content',start);
 assert.ok(start>=0&&end>start);
 const route=setup.slice(start,end);
 assert.match(route,/Test-Path -LiteralPath \$existingState/);
 assert.match(route,/Show Maintenance Center/);
 assert.match(route,/Review-ArsInstallationIdentity \$installedProject \$existingState/);
 assert.match(route,/Get-FileHash -LiteralPath \$recoveryEntry/);
 assert.match(route,/Open Recovery Center/);
 assert.match(route,/View recovery diagnostics/);
 assert.match(route,/return\s+\}\s+if \(\$registrationRecoveryBlocked\) \{throw 'Unresolved setup checkpoint blocks fresh installation\.'\}\s+Assert-FreshFiles/);
 assert.doesNotMatch(route,/Remove-Item|Copy-Item|Set-Content|Invoke-ArsSetupStage|Prepare-ArsRepair|Register DATABASE/);
 assert.match(setup,/Existing installation or recovery state detected\. Contact support/);
});
test('exact-package repair preserves live files and cannot grant activation',()=>{
 const repair=read('windows-prepare-repair.ps1');
 assert.match(repair,/Exact installed package and release identity required/);
 assert.match(repair,/Copy-ArsPilotRelease \$source \$candidate/);
 assert.match(repair,/backupVerified=\$false;activationAllowed=\$false;startupAllowed=\$false;repairApplied=\$false/);
 assert.match(repair,/Unresolved maintenance evidence\. Repair preparation blocked/);
 assert.doesNotMatch(repair,/Remove-Item|docker compose|Start-Process/);
});

test('unverified registration checkpoints route to diagnostics and never permit fresh setup or execution',()=>{
 const setup=read('setup-wizard.ps1');
 const start=setup.indexOf('$registrationRecoveryBlocked=$false');
 const end=setup.indexOf('$terms=Get-Content',start);
 assert.ok(start>=0&&end>start);
 const route=setup.slice(start,end);
 assert.match(route,/try \{ \$recovery=Find-ArsRegistrationRecovery \$root \}\s+catch \{\s+\$registrationRecoveryBlocked=\$true/);
 assert.match(route,/if \(-not \(Test-Path -LiteralPath \$existingState\)\) \{[\s\S]*?Show-ArsSetupPage 'Interrupted installation requires review'[\s\S]*?return/);
 assert.match(route,/if \(-not \$registrationRecoveryBlocked -and \(Test-Path -LiteralPath \$maintenance -PathType Leaf\) -and -not \(Test-Path -LiteralPath \(Join-Path \$existingState 'runtime-registration.json'\)\)\)/);
 assert.match(route,/if \(-not \$registrationRecoveryBlocked -and \(Test-Path -LiteralPath \(Join-Path \$existingState 'runtime-registration.json'\) -PathType Leaf\)\) \{[\s\S]*?Add-ArsRegisteredDirectMaintenanceShortcut \$existingState 'CREATE VERIFIED MAINTENANCE SHORTCUT'/);
 assert.match(route,/\$direct.originalShortcutRetained -ne \$true -or \$direct.activationAllowed -ne \$false/);
 assert.match(route,/if \(\$registrationRecoveryBlocked\) \{throw 'Interrupted registration requires read-only review\.'\}/);
 assert.match(route,/Only read-only review is available/);
 assert.match(route,/if \(\$registrationRecoveryBlocked\) \{throw 'Unresolved setup checkpoint blocks fresh installation\.'\}\s+Assert-FreshFiles/);
 assert.match(setup,/Recovery requires the same verified installer version/);
});

test('installed PostgreSQL health probe uses TCP and the separate administrative database',()=>{
 const compose=read('windows-pilot-compose.yml'),stage=read('windows-setup-stage.ps1');
 assert.match(compose,/POSTGRES_DB: hardware_pos_ars/);
 assert.match(compose,/test: \["CMD-SHELL", "pg_isready -h 127\.0\.0\.1 -U ars -d postgres"\]/);
 assert.doesNotMatch(compose,/pg_isready[^\r\n]*-d hardware_pos_ars/);
 assert.match(compose,/restart: unless-stopped/);
 assert.match(compose,/pilot_pgdata:\/var\/lib\/postgresql\/data/);
 assert.match(stage,/compose -p ars-windows-pilot --env-file \.env\.local -f scripts\/windows-pilot-compose\.yml up -d --wait/);
});

test('native extraction checks expanded payload size and only cleans the current completed staging attempt',()=>{
 const native=read('windows-native-setup.cs'),wizard=read('setup-wizard.ps1');
 assert.ok(native.indexOf('CheckExtractionSpace(baseFolder,expandedBytes)')<native.indexOf('Directory.CreateDirectory(folder)'));
 assert.match(native,/expandedBytes=checked\(expandedBytes\+item.Length\)/);
 assert.match(native,/drive.AvailableFreeSpace/);
 assert.match(native,/if\(process.ExitCode==23\)\{CleanupCompletedStaging\(root\);return 0;\}/);
 assert.match(native,/AssertUnlinkedTree\(folder\);\s*Directory.Delete\(folder,true\)/);
 assert.match(native,/ARS_NATIVE_SETUP_STAGING/);
 assert.match(wizard,/Write-ArsSetupCheckpoint 'completed'\s+\$setupCompleted=\$true/);
 assert.match(wizard,/if \(\$setupCompleted -and \$nativeStaging -and \$nativeStaging -ieq \$setupSource -and \$root -ine \$setupSource/);
 assert.match(wizard,/\{exit 23\}/);
});
test('fresh setup checks capacity before prerequisites and copies while repair retains its own smaller copy reserve',()=>{
 const wizard=read('setup-wizard.ps1'),copy=read('windows-setup-destination.ps1');
 assert.ok(wizard.indexOf('Assert-ArsSetupDiskSpace $env:WINDIR 8GB')<wizard.indexOf('$prerequisitesReady=Install-ArsMissingPrerequisites'));
 assert.match(wizard,/\$script:arsFreshSetupReserve=if \(\$sameVolume\) \{11GB\} else \{3GB\}/);
 assert.ok(copy.indexOf('Assert-ArsSetupDiskSpace $destination ($copyBytes+$reserve)')<copy.indexOf('New-Item -ItemType Directory -Path $destination'));
 assert.match(copy,/\$copyBytes\+=\(Get-Item -LiteralPath \$file\).Length/);
 assert.match(copy,/\$drive.AvailableFreeSpace/);
});
