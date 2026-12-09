import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createEmailDeliveryBinding} from '../backend/services/businessEmailReplayGuard.mjs';
import {createManagedMailBindingStore} from '../scripts/managed-mail-binding.mjs';

const origin='https://mail.example.com';
async function fixture({withGuard=true}={}){
 const root=await mkdtemp(join(tmpdir(),'ars-managed-binding-'));
 const owner={revision:randomUUID(),userId:'usr-owner',userCreatedAt:'2026-12-01T00:00:00.000Z',email:'owner@example.com',enabled:true,verified:true,role:'Super Admin'};
 const database={database:'hardware_pos_ars',system_identifier:'123456789',database_oid:'12345'};
 if(withGuard)await createEmailDeliveryBinding(root,owner.revision,database,'managed');
 const records=new Map();let reads=0,writes=0,checks=0,remoteOwner='owner-1';
 const store={async read(name){reads++;if(!records.has(name))throw Error('Missing');return structuredClone(records.get(name));},async write(name,record){writes++;if(records.has(name))assert.deepEqual(records.get(name),record);else records.set(name,structuredClone(record));return true;}};
 const client={async inspectCredential(id,email){checks++;return email===owner.email?{state:'authorized',ownerId:remoteOwner,installationId:'device-1'}:{state:'unavailable'};}};
 const manager=createManagedMailBindingStore({root,origin,store,client});
 const selection={owner,database,credentialId:randomUUID(),ownerId:'owner-1',installationId:'device-1'};
 return {root,owner,database,selection,manager,records,store,client,stats:()=>({reads,writes,checks}),changeRemote:()=>{remoteOwner='other-owner';},close:()=>rm(root,{recursive:true,force:true})};
}
test('retains verified local and remote binding and opens the existing replay guard',async()=>{
 const f=await fixture();
 try{
  const b=await f.manager.retain(f.selection);
  assert.equal(b.credentialId,f.selection.credentialId);
  assert.equal(b.ownerRevision,f.owner.revision);
  const opened=await f.manager.open({owner:f.owner,database:f.database});
  assert.deepEqual(opened.binding,b);
  const job={id:'invoice-owner:tx-1',owner_revision:f.owner.revision};
  assert.equal(await opened.guard.reserve(job),true);
  assert.equal(await opened.guard.reserve(job),false);
  assert.equal(f.stats().writes,1);
  assert.equal(Object.hasOwn(f.records.values().next().value,'token'),false);
 }finally{await f.close();}
});
test('missing retained replay guard or managed binding never recreates evidence',async()=>{
 const f=await fixture({withGuard:false});
 try{
  assert.equal(await f.manager.open({owner:f.owner,database:f.database}),null);
  await assert.rejects(f.manager.retain(f.selection),/delivery evidence/);
  assert.equal(f.stats().writes,0);
  assert.equal(f.stats().checks,0);
 }finally{await f.close();}
});
test('restored database, different user incarnation and changed owner cannot open managed selection',async()=>{
 const f=await fixture();
 try{
  await f.manager.retain(f.selection);
  for(const owner of [{...f.owner,userCreatedAt:'2026-12-02T00:00:00.000Z'},{...f.owner,revision:randomUUID()},{...f.owner,enabled:false},{...f.owner,email:'other@example.com'},{...f.owner,role:'Store Manager'}]){
   assert.equal(await f.manager.open({owner,database:f.database}),null);
  }
  for(const database of [{...f.database,database_oid:'12346'},{...f.database,system_identifier:'123456790'}])assert.equal(await f.manager.open({owner:f.owner,database}),null);
  f.changeRemote();
  assert.equal(await f.manager.open({owner:f.owner,database:f.database}),null);
  assert.equal(f.stats().writes,1);
 }finally{await f.close();}
});
test('immutable selection cannot be replaced with another credential or service origin',async()=>{
 const f=await fixture();
 try{
  const retained=await f.manager.retain(f.selection);
  assert.deepEqual(await f.manager.retain(f.selection),retained);
  await assert.rejects(f.manager.retain({...f.selection,credentialId:randomUUID()}));
  const other=createManagedMailBindingStore({root:f.root,origin:'https://other.example.com',store:f.store,client:f.client});
  assert.equal(await other.open({owner:f.owner,database:f.database}),null);
  assert.deepEqual((await f.manager.open({owner:f.owner,database:f.database})).binding,retained);
 }finally{await f.close();}
});
