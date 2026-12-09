import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const ui=readFileSync(new URL('../src/components/BackupRecoveryView.tsx',import.meta.url),'utf8');
test('backup diagnostics are fixed read-only admin endpoints and integrated into backup center',()=>{
 for(const endpoint of ['drive-health','drive-recovery-inspection']){
  assert.ok(server.includes("app.get('/api/backup/"+endpoint+"', requireRole(['Super Admin'])"));
  assert.ok(ui.includes("'/api/backup/"+endpoint+"'"));
 }
 assert.ok(server.includes("'--health'"));
 assert.ok(server.includes("'--inspect-recovery'"));
 assert.match(ui,/health\.lockPresent/);
 assert.match(ui,/Inspect recovery evidence/);
 assert.match(ui,/No lock removal, retry, upload or restoration authorized/);
});

test('installed backup UI keeps consent and storage warnings visible',()=>{
 assert.match(server,/ARS_WINDOWS_PILOT==='1'/);
 assert.match(server,/activeBackupIdentity/);
 assert.match(server,/--upload-existing/);
 assert.match(server,/dailyInstalledCloudBackup/);
 assert.match(server,/ars_installed_cloud_schedule/);
 assert.match(ui,/Disable daily cloud backup/);
 assert.match(ui,/Low disk space/);
 assert.ok(server.includes("app.get('/api/backup/storage-health',requireRole(['Super Admin'])"));
});


test('backup history is searchable and bounded without restricting recovery archive selection',()=>{
 assert.match(ui,/aria-label="Search backup history"/);
 assert.match(ui,/aria-label="Filter backup history"/);
 assert.match(ui,/filteredHistory\.slice\(0,historyLimit\)/);
 assert.match(ui,/history\.filter\(row=>row.complete\)\.map/);
 assert.match(ui,/Show 12 more backups/);
 assert.match(ui,/!row.complete\?'Incomplete set':verified\[row.name\]/);
 assert.match(ui,/Individual backup files/);
 assert.match(ui,/Download complete package/);
 assert.match(ui,/Verify set/);
 assert.match(ui,/row.name\+'\.sha256'/);
});
test('backup navigation preserves confirmation and warnings across views',()=>{
 for(const section of ['backup','history','recovery','advanced'])assert.ok(ui.includes("workspace==='"+section+"'")||ui.includes("workspace!=='"+section+"'")||ui.includes("['"+section+"',"));
 assert.match(ui,/workspace!=='backup'&&workspace!=='recovery'&&health\?\.lockPresent/);
 assert.match(ui,/recoveryConfirmation !== 'RESTORE TEST'/);
 assert.match(ui,/recoveryConfirmation!=='RESTORE TEST'/);
 assert.match(ui,/This does not replace the working database/);
 assert.match(ui,/if \(busy \|\| cloudBusy \|\| inspectionBusy \|\| action \|\| !local\?\.enabled \|\| local.running\) return/);
});

test('installed recovery test verifies bound Docker cluster and reports structural issues without operational approval',()=>{
 const restore=readFileSync(new URL('../scripts/restore-local-postgres-test.ps1',import.meta.url),'utf8');
 assert.match(restore,/Confirm-ArsProtectedDockerCluster/);
 assert.match(restore,/Assert-RestoreCluster\s+docker exec \$Container createdb/);
 assert.match(restore,/Assert-RestoreCluster\s+docker exec \$Container pg_restore/);
 assert.match(restore,/ARS_RESTORE_TARGET=/);
 assert.match(server,/-ExpectedSystemIdentifier',restoreIdentity.system_identifier,'-ExpectedDatabaseOid',restoreIdentity.database_oid/);
 assert.match(server,/observed.system_identifier!==restoreIdentity.system_identifier/);
 assert.match(server,/operationalRecoveryAuthorized:false/);
 assert.match(ui,/Shared-stock integrity/);
 assert.match(ui,/Database-only archive/);
 assert.match(ui,/operational recovery not authorized/);
 assert.match(ui,/confirmation.ask/);
 assert.doesNotMatch(ui,/window.confirm\(/);
});

test('backup history exposes exact verified-set companions including fingerprint manifests and daily upload coverage',()=>{
 assert.match(server,/members=await backupCompanions\(name\)/);
 assert.match(server,/complete:members.length>0, members/);
 assert.match(ui,/row.members\?\?/);
 assert.match(ui,/Integrity manifest/);
 assert.match(ui,/Manifest checksum/);
 assert.match(ui,/Database verified today — uploads not included/);
});


test('backup overview distinguishes current-day verification, stale evidence and unavailable status',()=>{
 assert.match(ui,/aria-label="Backup protection overview"/);
 assert.match(ui,/dailyLocal\.day===reportDay\(new Date\(\)\)/);
 assert.match(ui,/dailyCurrent&&dailyLocal\.phase==='verified'&&!!dailyLocal\.verifiedAt/);
 assert.match(ui,/Number\.isFinite\(Date\.parse\(dailyLocal\.verifiedAt\)\)&&reportDay\(dailyLocal\.verifiedAt\)===dailyLocal\.day/);
 assert.match(ui,/Today’s backup not confirmed/);
 assert.match(ui,/if\(!r\.ok\)throw Error\('Daily backup status unavailable\.'\)/);
 assert.match(ui,/catch\{if\(!controller\.signal\.aborted\)setDailyLocal\(null\);\}/);
 assert.match(ui,/health\?\.health==='verified'&&!health\.lockPresent&&!health\.verificationOverdue&&!!health\.lastVerifiedAt/);
 assert.match(ui,/health&&health\.health!=='verified'\?healthLabels/);
 assert.match(ui,/Daily schedule not confirmed/);
 assert.match(ui,/A verified backup is not permission to replace live data/);
});
