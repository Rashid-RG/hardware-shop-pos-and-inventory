import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {authorizeClient,clientFields} from '../scripts/drive-oauth.mjs';
const client={client_id:'123456789-testonly.apps.googleusercontent.com',client_secret:'dummy_for_unit_test_only'};
async function file(t){
 const dir=await mkdtemp(join(tmpdir(),'drive-oauth-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return join(dir,'rclone.conf');
}
for(const scope of ['drive','drive.readonly']){
 test('dedicated '+scope+' settings survive authorization without appearing in arguments',async t=>{
  const path=await file(t);
  await writeFile(path,'[ars-drive]\ntype = drive\n'+clientFields(client));
  const calls=[];
  const run=async(exe,args)=>{
   calls.push(args);
   return JSON.stringify({'ars-drive':{...client,type:'drive',scope,token:JSON.stringify({access_token:'a',refresh_token:'b'})}});
  };
  await authorizeClient(run,'rclone',path,scope);
  assert.deepEqual(calls[0].slice(2,7),['config','update','ars-drive','scope',scope]);
  for(const value of Object.values(client))assert.equal(JSON.stringify(calls).includes(value),false);
 });
}
test('reject missing clients and injected configuration before launching Google',async t=>{
 const path=await file(t);
 let calls=0;
 for(const fields of [{},{...client,client_secret:'x'.repeat(20)+'\nremote=bad'},{...client,client_id:'not-google'}])
  await assert.rejects(authorizeClient(async()=>calls++,'exe',path,'drive',undefined,fields));
 assert.equal(calls,0);
});
test('reconnect rejects client replacement and incomplete refresh tokens',async t=>{
 for(const override of [{client_secret:'changed_for_test_only'},{token:'{}'}]){
  const run=async()=>JSON.stringify({'ars-drive':{...client,type:'drive',scope:'drive',token:'{}',...override}});
  await assert.rejects(authorizeClient(run,'exe',await file(t),'drive',undefined,client),/changed|incomplete/);
 }
});
