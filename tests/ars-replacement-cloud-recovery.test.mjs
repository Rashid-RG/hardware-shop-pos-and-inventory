import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('replacement recovery uses original keys and file-scoped access with local upload protection before publishing config',()=>{
 const s=read('scripts/drive-setup.mjs');
 assert.match(read('scripts/drive-oauth.mjs'),/export const driveScope='drive\.file'/);
 assert.ok(s.includes('const scope=driveScope;'));
 assert.ok(s.includes('await authorizeClient(run,ctx.exe,config,scope,signal)'));
 assert.ok(s.includes('checkBackupFolders(dirs,recoveryOnly)'));
 assert.ok(s.includes('checkRecovery()'));
 const steps=['parseEncryptedSets(await run','if(!sets.length)throw', "resolve(parent,'recovery-only.json')","recoveryOnly?{mode:'recovery-only'}","await link(config,resolve(parent,'rclone.conf'))"];
 let previous=-1;
 for(const step of steps){
  const index=s.indexOf(step);
  assert.ok(index>previous,step);
  previous=index;
 }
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
