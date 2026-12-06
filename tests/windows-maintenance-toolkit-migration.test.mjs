import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../scripts/review-windows-maintenance-toolkit-migration.ps1',import.meta.url),'utf8');
test('maintenance toolkit review keeps original registration and independently checks both full release identities',()=>{
 assert.match(source,/Local\\ARSDistributorPOSLauncher/);
 assert.match(source,/\$mutex\.WaitOne\(0\)/);
 assert.match(source,/AbandonedMutexException.*throw/);
 assert.match(source,/Get-ArsRegisteredPermanentRuntime \$original \$state/);
 assert.match(source,/Get-ArsInstalledReleaseReview \$original \$oldVersion 'previous' \$state/);
 assert.match(source,/Get-ArsInstalledReleaseReview \$candidate \$Version 'candidate' \$state/);
 assert.match(source,/\[version\]\$Version -le \[version\]\$oldVersion/);
 assert.match(source,/retained-initial-installation/);
 assert.match(source,/signed-source-and-local-build/);
 assert.match(source,/Get-RegistrationEvidence\) -cne \$before/);
 assert.match(source,/executionAllowed=\$false;migrationAllowed=\$false;activationAllowed=\$false;startupAllowed=\$false/);
 assert.doesNotMatch(source,/Start-Process|Stop-Process|Move-Item|Copy-Item|Remove-Item|Set-Content|WriteAllText|Invoke-Expression/);
});
test('existing selection, maintenance and incident evidence are never interpreted as fresh toolkit migration',()=>{
 for(const marker of ['installed-selected-release.json','installed-operational-release.json','installed-update-pending.json','maintenance.json','.ars-writer-loss.json','repair-operational-authorization.json','recovery-bootstrap-transaction'])assert.ok(source.includes(marker));
 const first=source.indexOf(' Assert-NoToolkitMigrationConflict\n $before');
 const last=source.lastIndexOf(' Assert-NoToolkitMigrationConflict');
 assert.ok(first>=0&&last>first&&last>source.indexOf('$next=Get-ArsInstalledReleaseReview'));
});
