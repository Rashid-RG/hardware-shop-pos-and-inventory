import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {checkRecoveryMode} from '../scripts/backup-rclone.mjs';
import {authorizeClient,clientFields,checkBackupFolders} from '../scripts/drive-oauth.mjs';
const client={client_id:'123456789-testonly.apps.googleusercontent.com',client_secret:'dummy_for_unit_test_only'};
async function file(t){
 const dir=await mkdtemp(join(tmpdir(),'drive-oauth-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return join(dir,'rclone.conf');
}
for(const reconnect of [false,true]){
 const scope='drive.file';
 test((reconnect?'reconnect ':'setup ')+scope+' settings survive authorization without appearing in arguments',async t=>{
  const path=await file(t);
  if(!reconnect)await writeFile(path,'[ars-drive]\ntype = drive\n'+clientFields(client));
  const calls=[];
  const run=async(exe,args)=>{
   calls.push(args);
   return JSON.stringify({'ars-drive':{...client,type:'drive',scope,token:JSON.stringify({access_token:'a',refresh_token:'b'})}});
  };
  await authorizeClient(run,'rclone',path,scope,undefined,reconnect?client:undefined);
  assert.deepEqual(calls[0].slice(2,7),['config','update','ars-drive','scope',scope]);
  for(const value of Object.values(client))assert.equal(JSON.stringify(calls).includes(value),false);
 });
}
test('reject missing clients and injected configuration before launching Google',async t=>{
 const path=await file(t);
 let calls=0;
 for(const fields of [{},{...client,client_secret:'x'.repeat(20)+'\nremote=bad'},{...client,client_id:'not-google'}])
  await assert.rejects(authorizeClient(async()=>calls++,'exe',path,'drive.file',undefined,fields));
 assert.equal(calls,0);
});
test('reconnect rejects client replacement and incomplete refresh tokens',async t=>{
 for(const override of [{scope:'drive'},{client_secret:'changed_for_test_only'},{token:'{}'}]){
  const run=async()=>JSON.stringify({'ars-drive':{...client,type:'drive',scope:'drive.file',token:JSON.stringify({access_token:'a',refresh_token:'b'}),...override}});
  await assert.rejects(authorizeClient(run,'exe',await file(t),'drive.file',undefined,client),/changed|incomplete/);
 }
});
test('never launch a broad or ambiguous Drive grant',async t=>{
 let calls=0;
 for(const scope of ['drive','drive.readonly','drive.file,drive','',undefined])
  await assert.rejects(authorizeClient(async()=>calls++,'exe',await file(t),scope,undefined,client),/scope/);
 assert.equal(calls,0);
});
test('require one visible backup folder for recovery and none for new setup',()=>{
 checkBackupFolders('other/',false);
 checkBackupFolders('other/\r\nARS-Backups/\r\n',true);
 assert.throws(()=>checkBackupFolders('ars-backups/',false));
 assert.throws(()=>checkBackupFolders('',true));
 for(const recovery of [true,false])assert.throws(()=>checkBackupFolders('ARS-Backups/\nARS-Backups/',recovery));
});
test('retain the recovery upload block even when the standalone marker is missing',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'drive-mode-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const binding=join(folder,'connection-binding.json'),marker=join(folder,'recovery-only.json');
 const recovery=JSON.stringify({schema:1,mode:'recovery-only'});
 await writeFile(binding,JSON.stringify({schema:1,verifiedOwnerEmail:'owner@example.org'}));
 assert.equal(await checkRecoveryMode(folder),false);
 await writeFile(marker,recovery);
 assert.equal(await checkRecoveryMode(folder),true);
 await writeFile(binding,recovery);
 await rm(marker);
 assert.equal(await checkRecoveryMode(folder),true);
 await writeFile(binding,'{"schema":1,"mode":"unknown"}');
 await assert.rejects(checkRecoveryMode(folder));
});
