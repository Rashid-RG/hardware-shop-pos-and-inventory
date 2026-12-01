import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('Windows local and encrypted backup resolve the registered storage without inherited environment',()=>{
 assert.match(read('backup-local-postgres.ps1'),/Get-ArsWindowsBackupRuntimeRoot \$projectRoot -ProtectedMaintenance:\$clusterBound/);
 assert.match(read('resolve-windows-backup-directory.ps1'),/Get-ArsWindowsBackupRuntimeRoot \$root/);
 const drive=read('drive-backup.mjs');
 assert.doesNotMatch(drive,/if \(process.env.ARS_RUNTIME_ROOT === undefined\) return/);
 assert.match(drive,/resolve-windows-backup-directory\.ps1/);
});
test('backup selection fails closed for incomplete registration and unrelated incidents',()=>{
 const src=read('windows-runtime-paths.ps1');
 assert.match(src,/Incomplete permanent runtime registration/);
 assert.match(src,/Get-ArsRegisteredPermanentRuntime \$record.project \$state/);
 assert.match(src,/Backup release selection differs/);
 assert.match(src,/Unrelated migration or recovery incident blocks protected backup/);
 assert.match(src,/Explicit backup runtime differs from registered storage/);
});
