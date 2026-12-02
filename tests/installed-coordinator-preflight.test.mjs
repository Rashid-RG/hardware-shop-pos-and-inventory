import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,symlink,rm,realpath} from 'node:fs/promises';import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';import {tmpdir} from 'node:os';import {assertFreshCoordinatorPreflight,assertNoPendingBackupOperation,resolveCurrentInstalledRelease,validateCompatibilityPrerequisites} from '../scripts/installed-coordinator-preflight.mjs';
async function fixture(){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-preflight-'))),state=join(root,'state'),runtime=join(state,'runtime'),project=join(root,'release');
 for(const p of [state,runtime,join(runtime,'uploads'),join(runtime,'backups'),project])await mkdir(p);
 for(const p of [join(runtime,'.env.local'),join(state,'database-binding.json'),join(state,'release-signing-public.pem')])await writeFile(p,'fixture');
 await writeFile(join(project,'package.json'),JSON.stringify({version:'1.2.3'}));
 await symlink(project,join(state,'project'),'dir');
 return {root,project,loc:{platform:'linux',state,control:state,runtime}};
}
test('preflight accepts a plain permanent runtime and current registration', {skip:process.platform==='win32'},async()=>{
 const {root,project,loc}=await fixture();try{
 assert.equal(await assertFreshCoordinatorPreflight(loc),true);
 assert.deepEqual(await resolveCurrentInstalledRelease(loc,project,async()=>true),{project,version:'1.2.3'});
 }finally{await rm(root,{recursive:true,force:true});}
});
test('new preflight never bypasses a retained hold or writer-loss incident',{skip:process.platform==='win32'},async()=>{
 const {root,loc}=await fixture();try{
 await writeFile(join(loc.control,'installed-update-pending.json'),'{}');
 await assert.rejects(assertFreshCoordinatorPreflight(loc),/maintenance evidence/);
 await rm(join(loc.control,'installed-update-pending.json'));await writeFile(join(loc.runtime,'.ars-writer-loss.json'),'{}');
 await assert.rejects(assertFreshCoordinatorPreflight(loc),/Writer recovery or activation requires review/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('Windows images must be pinned before activation can begin',()=>{
 assert.equal(validateCompatibilityPrerequisites('linux'),true);
 assert.equal(validateCompatibilityPrerequisites('win32',{candidate:'sha256:'+'a'.repeat(64),previous:'sha256:'+'b'.repeat(64)}),true);
 assert.throws(()=>validateCompatibilityPrerequisites('win32',{candidate:'node:22'}),/before stopping billing/);
});

test('fresh preparation blocks each live or retained backup lock without deleting evidence',{skip:process.platform==='win32'},async()=>{
 const {root,loc}=await fixture();try{
  assert.equal(await assertFreshCoordinatorPreflight(loc),true);
  for(const name of ['.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock','.ARS-DRIVE-BACKUP.LOCK']){
   const lock=join(loc.runtime,'backups',name);
   await writeFile(lock,'retain');
   await assert.rejects(assertNoPendingBackupOperation(loc),/Backup or recovery operation/);
   await assert.rejects(assertFreshCoordinatorPreflight(loc),/before stopping billing/);
   assert.equal(await readFile(lock,'utf8'),'retain');
   await rm(lock);
  }
  assert.equal(await assertFreshCoordinatorPreflight(loc),true);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Mint preflight distinguishes idle persistent flock from a live backup',{skip:process.platform!=='linux'},async()=>{
 const {root,loc}=await fixture();
 let child;
 try{
  const lock=join(loc.runtime,'backups','.mint-backup.lock');
  await writeFile(lock,'');
  assert.equal(await assertNoPendingBackupOperation(loc),true);
  child=spawn('/usr/bin/python3',['-I','-u','-c','import fcntl,sys; f=open(sys.argv[1],"r"); fcntl.flock(f,fcntl.LOCK_EX); print("ready",flush=True); sys.stdin.read()',lock],{stdio:['pipe','pipe','pipe']});
  const exited=once(child,'exit');
  const ready=await Promise.race([once(child.stdout,'data').then(([chunk])=>String(chunk).trim()),exited.then(()=>{throw Error('Lock fixture exited early');})]);
  assert.equal(ready,'ready');
  await assert.rejects(assertNoPendingBackupOperation(loc),/Mint backup lock is busy/);
  child.stdin.end();await exited;child=undefined;
  assert.equal(await assertNoPendingBackupOperation(loc),true);
  assert.equal(await readFile(lock,'utf8'),'');
 }finally{if(child){child.stdin.end();child.kill();}await rm(root,{recursive:true,force:true});}
});
