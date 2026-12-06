import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('replacement recovery uses original keys and a read-only Google scope before publishing config',()=>{
 const s=read('scripts/drive-setup.mjs');
 assert.match(s,/recoveryOnly\?'drive\.readonly':'drive'/);
 assert.match(s,/parseEncryptedSets\(await run/);
 assert.ok(s.indexOf("resolve(parent,'recovery-only.json')")<s.indexOf("await link(config,resolve(parent,'rclone.conf'))"));
 assert.match(s,/settings\['ars-drive'\]\.scope/);
});
test('cloud write entry points reject recovery-only connections',()=>{
 const worker=read('scripts/drive-backup.mjs');
 assert.match(worker,/async function runDailyBackup\(directory,existingArchive\) \{\s*await assertCloudUploadAllowed\(\)/);
 const api=read('server.ts');
 assert.match(api,/async function installedCloudRun\(\)\{\s*await assertCloudUploadAllowed\(\)/);
 assert.match(api,/await assertCloudUploadAllowed\(\);\s*if\(!await firstCloudBackupVerified/);
 assert.match(read('scripts/backup-rclone.mjs'),/if\(await recoveryOnlyConnection\(\)\)throw Error/);
});
