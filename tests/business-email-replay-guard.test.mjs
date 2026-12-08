import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEmailDeliveryBinding,openEmailDeliveryGuard} from '../backend/services/businessEmailReplayGuard.mjs';
const revision='12345678-1234-4123-8123-123456789abc';
const database={database:'hardware_pos_ars',system_identifier:'123',database_oid:'456'};
test('missing or different database evidence pauses automatic delivery',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-email-guard-'));t.after(()=>rm(root,{recursive:true,force:true}));
 assert.equal(await openEmailDeliveryGuard(root,revision,database),null);
 await createEmailDeliveryBinding(root,revision,database);
 assert.equal(await openEmailDeliveryGuard(root,revision,{...database,database_oid:'999'}),null);
 await assert.rejects(createEmailDeliveryBinding(root,revision,database));
 assert.ok(await openEmailDeliveryGuard(root,revision,database));
});
test('intent persists outside restored database and cannot be reserved twice',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-email-guard-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await createEmailDeliveryBinding(root,revision,database);
 const job={id:'invoice-owner:tx',owner_revision:revision};
 const first=await openEmailDeliveryGuard(root,revision,database);
 assert.equal(await first.reserve(job),true);
 const restarted=await openEmailDeliveryGuard(root,revision,database);
 assert.equal(await restarted.reserve(job),false);
 assert.equal(await restarted.reserve({...job,id:'invoice-owner:other'}),true);
 await assert.rejects(restarted.reserve({...job,owner_revision:'different'}));
});
