import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {createEmailDeliveryBinding,replaceEmailDeliveryBinding,openEmailDeliveryGuard} from '../backend/services/businessEmailReplayGuard.mjs';
import {quarantinePreviousOwnerJobs} from '../backend/services/businessEmailOutbox.mjs';
const old='12345678-1234-4123-8123-123456789abc',next='12345678-1234-4123-8123-123456789abd';
const identity={database:'hardware_pos_ars',system_identifier:'123',database_oid:'456'};
test('new activation invalidates old database revision and retains intent evidence',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-reactivation-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await createEmailDeliveryBinding(root,old,identity);
 const guard=await openEmailDeliveryGuard(root,old,identity);
 assert.equal(await guard.reserve({id:'invoice-owner:old',owner_revision:old}),true);
 await replaceEmailDeliveryBinding(root,next,identity);
 assert.equal(await openEmailDeliveryGuard(root,old,identity),null);
 const newGuard=await openEmailDeliveryGuard(root,next,identity);
 assert.equal(await newGuard.reserve({id:'invoice-owner:new',owner_revision:next}),true);
 assert.equal(await newGuard.reserve({id:'invoice-owner:new',owner_revision:next}),false);
 assert.equal(await guard.reserve({id:'invoice-owner:old',owner_revision:old}),false);
});
test('quarantine never deletes records or changes accepted history',async()=>{
 const queries=[];await quarantinePreviousOwnerJobs({async query(q){queries.push(q);return {rowCount:3};}});
 assert.equal(queries.length,1);assert.match(queries[0],/state='uncertain'/);assert.match(queries[0],/WHERE state IN \('queued','preparing','sending'\)/);
 assert.doesNotMatch(queries[0],/DELETE|TRUNCATE/);
});
test('reactivation requires original owner, explicit confirmation and fresh OTP context',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(s,/user_id=\$1 AND email=\$2 AND user_created_at=\$3 AND enabled AND transport='smtp' FOR UPDATE/);
 assert.match(s,/emailReactivationRevision\(getAuthRevision\(account\),context\)/);
 assert.match(s,/confirmation!=='RESUME NEW NOTIFICATIONS ONLY'/);
 const route=s.split("app.post('/api/admin/business-email/verify'")[1].split('// Safe, read-only support snapshot.')[0];
 assert.ok(route.indexOf('await quarantinePreviousOwnerJobs')<route.indexOf('await replaceEmailDeliveryBinding'));
 assert.ok(route.indexOf('await replaceEmailDeliveryBinding')<route.lastIndexOf("await client.query('COMMIT')"));
});
