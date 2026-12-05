import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {resolveBackupRclone} from '../scripts/backup-rclone.mjs';
test('Windows bundle resolves exact verified tool without PATH mutation; corruption fails closed',async()=>{
 const root=await mkdtemp(join(tmpdir(),'ars-rclone-test-'));
 try{
  assert.equal(await resolveBackupRclone(root,'win32'),'rclone');
  assert.equal(await resolveBackupRclone(root,'linux'),'rclone');
  const relative='installer-runtime/rclone-windows-x64/rclone.exe',exe=join(root,relative);
  await mkdir(join(root,'installer-runtime/rclone-windows-x64'),{recursive:true});
  await writeFile(exe,'fixture');
  await assert.rejects(resolveBackupRclone(root,'win32'),/Unregistered/);
  const sha256=createHash('sha256').update('fixture').digest('hex');
  await writeFile(join(root,'PILOT-FILES.json'),JSON.stringify({[relative]:{sha256}}));
  assert.equal(await resolveBackupRclone(root,'win32'),exe);
  await writeFile(exe,'changed');await assert.rejects(resolveBackupRclone(root,'win32'),/integrity/);
  await rm(exe);await assert.rejects(resolveBackupRclone(root,'win32'),/ENOENT/);
 }finally{await rm(root,{recursive:true,force:true});}
});
