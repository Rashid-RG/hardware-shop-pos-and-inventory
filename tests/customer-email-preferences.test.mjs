import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCustomerEmailPreferences,readCustomerEmailPreferences,saveCustomerEmailPreferences,invalidateChangedCustomerEmail} from '../backend/services/customerEmailPreferences.mjs';
const consent={enabled:true,kinds:['invoice','overdue-reminder'],overdueDays:7,reviewedEmail:'customer@example.com',reviewed:true,evidence:'Customer confirmed address and permission'};
test('explicit review, exact supported kinds and bounded interval required',()=>{
 assert.deepEqual(parseCustomerEmailPreferences(consent).kinds,['invoice','overdue-reminder']);
 for(const patch of [{reviewed:false},{reviewedEmail:'other@example.com,customer@example.com'},{kinds:['invoice','invoice']},{kinds:['arbitrary']},{overdueDays:1},{evidence:''}])assert.throws(()=>parseCustomerEmailPreferences({...consent,...patch}));
 assert.deepEqual(parseCustomerEmailPreferences({...consent,enabled:false}).kinds,[]);
});
test('unreviewed, changed or recreated customer is not eligible, even when email saved',async()=>{
 for(const row of [{email:consent.reviewedEmail},{email:consent.reviewedEmail,enabled:true,revision:'r',current_review:false,kinds:consent.kinds}]){
  const result=await readCustomerEmailPreferences({query:async()=>({rows:[row]})},'s','c');
  assert.equal(result.enabled,false);assert.equal(result.deliveryAvailable,false);
 }
 await assert.rejects(()=>readCustomerEmailPreferences({query:async()=>{throw Error('unexpected');}},'s','cust-walkin'),/named customer/);
});
test('customer preference write locks current customer, retains consent event and never enables delivery',async()=>{
 const calls=[];const client={async query(sql,args){calls.push({sql,args});return {rows:sql.startsWith('SELECT email')?[{email:consent.reviewedEmail,incarnation:'2026-12-10 00:00:00+00'}]:[]};},release(){}};
 const result=await saveCustomerEmailPreferences({connect:async()=>client},'shop-1','customer-1','admin',consent);
 assert.equal(result.deliveryAvailable,false);
 assert.match(calls[1].sql,/shop_id=\$1 AND id=\$2 FOR UPDATE/);
 assert.deepEqual(calls[1].args,['shop-1','customer-1']);
 assert.match(calls[2].sql,/INSERT INTO ars_customer_email_preferences/);
 assert.match(calls[3].sql,/INSERT INTO ars_customer_email_preference_events/);
 assert.equal(calls[4].sql,'COMMIT');
 calls.length=0;
 await assert.rejects(()=>saveCustomerEmailPreferences({connect:async()=>client},'shop-1','customer-1','admin',{...consent,reviewedEmail:'wrong@example.com'}),/email changed/);
 assert.equal(calls.at(-1).sql,'ROLLBACK');
 assert.equal(calls.length,3);
});
test('address changes revoke permission and retain an audit event atomically',async()=>{
 const calls=[];await invalidateChangedCustomerEmail({query:async(sql,args)=>calls.push({sql,args})},'s','c','new@example.com','admin');
 assert.equal(calls.length,1);assert.match(calls[0].sql,/enabled=FALSE/);
 assert.match(calls[0].sql,/email IS DISTINCT FROM/);assert.match(calls[0].sql,/INSERT INTO ars_customer_email_preference_events/);
 assert.deepEqual(calls[0].args.slice(0,3),['s','c','new@example.com']);
});

test('stale preferences revision cannot overwrite a later review or withdrawal',async()=>{
 const calls=[];const client={async query(sql,args){calls.push(sql);return {rows:sql.startsWith('SELECT email')?[{email:consent.reviewedEmail,incarnation:'2026-12-10 00:00:00+00'}]:sql.startsWith('SELECT revision')?[{revision:'new-review'}]:[]};},release(){}};
 await assert.rejects(()=>saveCustomerEmailPreferences({connect:async()=>client},'s','c','admin',{...consent,expectedRevision:null}),/preferences changed/);
 assert.equal(calls.at(-1),'ROLLBACK');assert.equal(calls.some(s=>s.startsWith('INSERT')),false);
});

function savedInvoice(overrides={}){
 const saved={revision:'existing',enabled:true,email:consent.reviewedEmail,incarnation:'2026-12-10 00:00:00+00',kinds:['invoice'],overdue_days:7,evidence:consent.evidence,...overrides};
 const events=[];
 const client={release(){},async query(sql){
  events.push(sql);
  if(sql.startsWith('SELECT email'))return {rows:[{email:consent.reviewedEmail,incarnation:'2026-12-10 00:00:00+00'}]};
  if(sql.startsWith('SELECT revision'))return {rows:[saved]};
  return {rows:[]};
 }};
 const save=patch=>saveCustomerEmailPreferences({connect:async()=>client},'shop','buyer','admin',
  {...consent,kinds:['invoice'],expectedRevision:'existing',...patch},
  async ({preferenceRevision})=>events.push('revoke '+preferenceRevision));
 return {save,events};
}
test('repeat invoice save preserves verification revision without revoking or inventing approval',async()=>{
 const {save,events}=savedInvoice();
 const result=await save({evidence:'  '+consent.evidence+' '});
 assert.equal(result.revision,'existing');
 assert.equal(result.deliveryAvailable,false);
 assert.equal(events.some(x=>/revoke|INSERT|UPDATE ars_/.test(x)),false);
 assert.equal(events.at(-1),'COMMIT');
});
test('duplicate protection never skips stale checks, withdrawal, changed scope or replacement customers',async()=>{
 const stale=savedInvoice();
 await assert.rejects(stale.save({expectedRevision:'old'}),/Reload/);
 assert.equal(stale.events.at(-1),'ROLLBACK');
 for(const [previous,patch] of [
  [{},{enabled:false,evidence:'Withdrawn'}],[{},{kinds:['invoice','quotation']}],
  [{},{overdueDays:14}],[{incarnation:'different'},{}],[{email:'old@example.com'},{}],[{enabled:false},{}]
 ]){
  const {save,events}=savedInvoice(previous);
  assert.notEqual((await save(patch)).revision,'existing');
  assert.equal(events.filter(x=>x==='revoke existing').length,1);
  assert.ok(events.find(x=>x.startsWith('INSERT INTO ars_customer_email_preference_events')));
 }
});
