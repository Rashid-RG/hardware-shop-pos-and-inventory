import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, symlink, rename, rm, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, basename} from 'node:path';
import {verifyBackup} from '../scripts/verify-backup.mjs';

async function fixture(t) {
 const dir=await mkdtemp(join(tmpdir(),'ars-backup-files-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const dump=join(dir,'ars-test-database-only.dump');
 const data='disposable database archive';
 const digest=createHash('sha256').update(data).digest('hex');
 await writeFile(dump,data);
 await writeFile(dump+'.sha256',digest+'  '+basename(dump)+'\n');
 return {dir,dump};
}

test('regular backup files verify and directories do not',async t=>{
 const {dump}=await fixture(t);
 assert.match(await verifyBackup(dump),/Database checksum matches/);
 await rm(dump+'.sha256');
 await mkdir(dump+'.sha256');
 await assert.rejects(verifyBackup(dump),/regular file/);
});

for(const component of ['dump','checksum','dangling-upload']){
 test('reject linked backup component: '+component,{skip:process.platform==='win32'?'Windows symlink privileges vary':false},async t=>{
  const {dir,dump}=await fixture(t);
  if(component==='dangling-upload'){
   await symlink(join(dir,'missing'),dump.slice(0,-5)+'-uploads.zip');
  }else{
   const path=component==='dump'?dump:dump+'.sha256';
   const external=join(dir,'other-file');
   await rename(path,external);
   await symlink(external,path);
  }
  await assert.rejects(verifyBackup(dump));
 });
}
