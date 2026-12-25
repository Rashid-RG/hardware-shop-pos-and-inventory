import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,readdir,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCustomerDeliveryBinding,openCustomerDeliveryGuard,attestCustomerConsent,retainCustomerConsentRevocation} from '../backend/services/customerEmailReplayGuard.mjs';
import {saveCustomerEmailPreferences,invalidateChangedCustomerEmail} from '../backend/services/customerEmailPreferences.mjs';
const installation='12345678-1234-4123-8123-123456789abc',revision='12345678-1234-4123-8123-123456789abd',next='12345678-1234-4123-8123-123456789abe';
const database={database:'hardware_pos_ars',system_identifier:'123',database_oid:'456'};
const scope={shopId:'s',customerId:'c',preferenceRevision:revision,recipient:'private@example.com',incarnation:'2026-12-10'};
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'ars-consent-'));t.after(()=>rm(root,{recursive:true,force:true}));await createCustomerDeliveryBinding(root,installation,database);return root;}
test('restored database revision cannot restore revoked consent even after restart or address change back',async t=>{
 const root=await fixture(t),g=await openCustomerDeliveryGuard(root,installation,database);
 assert.equal(await g.authorizeConsent(scope),false);
 assert.equal(await attestCustomerConsent(root,installation,database,scope),true);
 assert.equal(await g.authorizeConsent(scope),true);
 assert.equal(await g.authorizeConsent({...scope,recipient:'other@example.com'}),false);
 assert.equal(await g.authorizeConsent({...scope,incarnation:'2026-12-11'}),false);
 assert.equal(await g.authorizeConsent({...scope,incarnation:undefined}),false);
 assert.equal(await retainCustomerConsentRevocation(root,scope),true);
 const restarted=await openCustomerDeliveryGuard(root,installation,database);
 assert.equal(await restarted.authorizeConsent(scope),false);
 assert.equal(await attestCustomerConsent(root,installation,database,scope),false);
 assert.equal(await restarted.authorizeConsent({...scope,preferenceRevision:next}),false);
 assert.equal(await attestCustomerConsent(root,installation,database,{...scope,preferenceRevision:next}),true);
 assert.equal(await restarted.authorizeConsent({...scope,preferenceRevision:next}),true);
 assert.equal(await restarted.authorizeConsent(scope),false);
 const dir=join(root,'customer-email-delivery-evidence');
 for(const f of await readdir(dir))assert.doesNotMatch(await readFile(join(dir,f),'utf8'),/private@example\.com/);
});
test('missing positive evidence or binding fails closed',async t=>{
 const root=await fixture(t);await attestCustomerConsent(root,installation,database,scope);
 const g=await openCustomerDeliveryGuard(root,installation,database),dir=join(root,'customer-email-delivery-evidence');
 const file=(await readdir(dir)).find(x=>x.endsWith('.approved'));
 await unlink(join(dir,file));assert.equal(await g.authorizeConsent(scope),false);
 await unlink(join(dir,'binding.json'));assert.equal(await g.authorizeConsent(scope),false);
});
const consent={enabled:true,kinds:['invoice'],overdueDays:7,reviewedEmail:scope.recipient,reviewed:true,evidence:'Customer confirmed',expectedRevision:revision};
function dbFixture(){
 const calls=[];const c={async query(sql,args){calls.push(sql);return {rows:sql.startsWith('SELECT email')?[{email:scope.recipient,incarnation:'2026-12-10'}]:sql.startsWith('SELECT revision')?[{revision}]:[]};},release(){}};
 return {calls,c,db:{connect:async()=>c}};
}
test('preference replacement retains revocation before writing and rolls back on evidence error',async()=>{
 const f=dbFixture();
 await saveCustomerEmailPreferences(f.db,'s','c','admin',consent,async s=>{assert.deepEqual(s,{shopId:'s',customerId:'c',preferenceRevision:revision});f.calls.push('external-revocation');});
 assert.ok(f.calls.indexOf('external-revocation')<f.calls.findIndex(s=>s.startsWith('INSERT INTO ars_customer_email_preferences')));
 const bad=dbFixture();await assert.rejects(saveCustomerEmailPreferences(bad.db,'s','c','admin',consent,async()=>{throw Error('disk unavailable');}),/disk unavailable/);
 assert.equal(bad.calls.at(-1),'ROLLBACK');assert.equal(bad.calls.some(s=>s.startsWith('INSERT')),false);
});
test('address change retains old revision before database invalidation',async()=>{
 const f=dbFixture();await invalidateChangedCustomerEmail(f.c,'s','c','new@example.com','admin',async s=>{assert.equal(s.preferenceRevision,revision);f.calls.push('external-revocation');});
 assert.equal(f.calls[1],'external-revocation');assert.match(f.calls[2],/UPDATE ars_customer_email_preferences SET enabled=FALSE/);
});

test('saving identical invoice consent preserves local proof and cannot undo a withdrawal',async t=>{
 const root=await fixture(t);
 const client={release(){},async query(sql){
  if(sql.startsWith('SELECT email'))return {rows:[{email:scope.recipient,incarnation:scope.incarnation}]};
  if(sql.startsWith('SELECT revision'))return {rows:[{revision,enabled:true,email:scope.recipient,
   incarnation:scope.incarnation,kinds:['invoice'],overdue_days:7,evidence:consent.evidence}]};
  return {rows:[]};
 }};
 const save=()=>saveCustomerEmailPreferences({connect:async()=>client},'s','c','admin',consent,
  prior=>retainCustomerConsentRevocation(root,prior));
 const allowed=async()=> (await openCustomerDeliveryGuard(root,installation,database)).authorizeConsent(scope);
 assert.equal(await attestCustomerConsent(root,installation,database,scope),true);
 await save();
 assert.equal(await allowed(),true);
 await retainCustomerConsentRevocation(root,scope);
 await save();
 assert.equal(await allowed(),false);
});
