import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,unlink,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCustomerDeliveryBinding,openCustomerDeliveryGuard,customerDeliveryIntentKey} from '../backend/services/customerEmailReplayGuard.mjs';
const revision='12345678-1234-4123-8123-123456789abc',other='12345678-1234-4123-8123-123456789abd';
const database={database:'hardware_pos_ars',system_identifier:'123',database_oid:'456'};
const job={shopId:'shop',customerId:'customer',kind:'invoice',sourceId:'invoice-1',preferenceRevision:revision,recipient:'private@example.com',amount:500};
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'ars-customer-mail-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;}
test('missing or mismatched installation/database evidence fails closed',async t=>{
 const root=await fixture(t);assert.equal(await openCustomerDeliveryGuard(root,revision,database),null);
 await createCustomerDeliveryBinding(root,revision,database);
 assert.equal(await openCustomerDeliveryGuard(root,other,database),null);
 assert.equal(await openCustomerDeliveryGuard(root,revision,{...database,database_oid:'999'}),null);
 await assert.rejects(createCustomerDeliveryBinding(root,revision,database));
 const guard=await openCustomerDeliveryGuard(root,revision,database);assert.ok(guard);
 await unlink(join(root,'customer-email-delivery-evidence','binding.json'));
 await assert.rejects(guard.reserve(job),/unavailable/);
});
test('one durable intent across concurrent workers, restart and changed recipient or preferences',async t=>{
 const root=await fixture(t);await createCustomerDeliveryBinding(root,revision,database);
 const g=await openCustomerDeliveryGuard(root,revision,database);
 assert.deepEqual((await Promise.all([g.reserve(job),g.reserve(job)])).sort(),[false,true]);
 const again=await openCustomerDeliveryGuard(root,revision,database);
 assert.equal(await again.reserve({...job,preferenceRevision:other,recipient:'changed@example.com'}),false);
 assert.equal(await again.reserve({...job,customerId:'other-customer'}),false);
 assert.equal(await again.reserve({...job,sourceId:'invoice-2'}),true);
 const intent=await readFile(join(root,'customer-email-delivery-evidence',customerDeliveryIntentKey(job)+'.intent'),'utf8');
 assert.doesNotMatch(intent,/private@example|customer|invoice-1|"amount"/);
});
test('reminder category changes cannot bypass the daily limit, while customers remain separate',()=>{
 const reminder={...job,kind:'due-reminder',sourceId:'2026-12-10'};
 assert.equal(customerDeliveryIntentKey(reminder),customerDeliveryIntentKey({...reminder,kind:'overdue-reminder'}));
 assert.notEqual(customerDeliveryIntentKey(reminder),customerDeliveryIntentKey({...reminder,customerId:'other'}));
 assert.notEqual(customerDeliveryIntentKey(reminder),customerDeliveryIntentKey({...reminder,shopId:'other'}));
 assert.throws(()=>customerDeliveryIntentKey({...job,customerId:'cust-walkin'}));
 assert.throws(()=>customerDeliveryIntentKey({...job,kind:'arbitrary'}));
});
test('symlinked evidence directory is rejected',async t=>{
 const root=await fixture(t),target=await fixture(t);
 if(process.platform==='win32'){t.skip('Windows symlink permissions vary');return;}
 await symlink(target,join(root,'customer-email-delivery-evidence'),'dir');
 await assert.rejects(createCustomerDeliveryBinding(root,revision,database));
 assert.equal(await openCustomerDeliveryGuard(root,revision,database),null);
});
