import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {activateManagedMail} from '../scripts/managed-mail-activation.mjs';
import {createEmailDeliveryBinding,openEmailDeliveryGuard,replaceEmailDeliveryBinding} from '../backend/services/businessEmailReplayGuard.mjs';

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ars-managed-activation-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const bootstrapId=randomUUID(),credentialId=randomUUID(),owner={role:'Super Admin',email:'owner@example.com',userId:'user-1',userCreatedAt:'2026-12-01T00:00:00.000Z'};
 const database={database:'hardware_pos_ars',system_identifier:'123456',database_oid:'12345'};
 const calls=[];
 let selected=null,current=true,publication=true,verified=true;
 const args={root,bootstrapId,owner,database,consent:true,
  registration:{async activationProof(){calls.push('proof');return verified?{state:'verified-staging',credentialId,ownerId:'owner-1',installationId:'device-1'}:{state:'not-confirmed'};}},
  bindingStore:{async retain(x){calls.push('retain');assert.ok(await openEmailDeliveryGuard(root,bootstrapId,database,'managed'));const b={credentialId:x.credentialId,ownerId:x.ownerId,installationId:x.installationId};if(selected)assert.deepEqual(selected,b);selected=b;},async open(){calls.push('open');return selected?{binding:selected}:null;}},
  stillCurrent:async()=>current,
  publishOwner:async(x,d)=>{calls.push('publish');assert.equal(x.revision,bootstrapId);assert.equal(x.email,owner.email);assert.deepEqual(d,database);assert.ok(selected);assert.ok(await openEmailDeliveryGuard(root,bootstrapId,database,'managed'));assert.equal(await openEmailDeliveryGuard(root,bootstrapId,database),null);return publication;}
 };
 return {args,calls,root,bootstrapId,database,failPublication:()=>{publication=false;},restorePublication:()=>{publication=true;},revoke:()=>{current=false;},unverify:()=>{verified=false;}};
}
test('activation retains managed-only guard and exact credential before publishing owner',async t=>{
 const f=await fixture(t);
 assert.deepEqual(await activateManagedMail(f.args),{state:'activated-staging'});
 assert.deepEqual(f.calls,['proof','retain','open','publish']);
 const guard=await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database,'managed');
 const job={id:'invoice-owner:tx-1',owner_revision:f.bootstrapId};
 assert.equal(await guard.reserve(job),true);
 assert.equal(await guard.reserve(job),false);
});
test('interrupted publication can repeat exact evidence without replacing replay history',async t=>{
 const f=await fixture(t);f.failPublication();
 await assert.rejects(activateManagedMail(f.args),/publication not confirmed/);
 const guard=await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database,'managed');
 const job={id:'invoice-owner:tx-1',owner_revision:f.bootstrapId};
 assert.equal(await guard.reserve(job),true);
 f.restorePublication();
 assert.deepEqual(await activateManagedMail(f.args),{state:'activated-staging'});
 assert.equal(await (await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database,'managed')).reserve(job),false);
 assert.equal(f.calls.filter(x=>x==='publish').length,2);
});
test('existing SMTP evidence cannot be overwritten by managed activation',async t=>{
 const f=await fixture(t);
 await createEmailDeliveryBinding(f.root,f.bootstrapId,f.database);
 await assert.rejects(activateManagedMail(f.args));
 assert.ok(await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database));
 assert.equal(await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database,'managed'),null);
 assert.deepEqual(f.calls,['proof']);
});
test('managed evidence cannot be read or replaced by SMTP reactivation',async t=>{
 const f=await fixture(t);
 await activateManagedMail(f.args);
 await assert.rejects(replaceEmailDeliveryBinding(f.root,randomUUID(),f.database),/Managed delivery cannot/);
 assert.equal(await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database),null);
 assert.ok(await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database,'managed'));
 assert.equal(await openEmailDeliveryGuard(f.root,f.bootstrapId,{...f.database,database_oid:'54321'},'managed'),null);
});
test('consent, authorization and verified remote proof are required before any binding or publication',async t=>{
 const f=await fixture(t);
 await assert.rejects(activateManagedMail({...f.args,consent:false}),/Explicit/);
 f.unverify();await assert.rejects(activateManagedMail(f.args),/Verified managed registration/);
 f.revoke();await assert.rejects(activateManagedMail(f.args),/identity changed/);
 assert.deepEqual(f.calls,['proof']);
 assert.equal(await openEmailDeliveryGuard(f.root,f.bootstrapId,f.database,'managed'),null);
});
