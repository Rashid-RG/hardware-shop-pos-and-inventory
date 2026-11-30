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
