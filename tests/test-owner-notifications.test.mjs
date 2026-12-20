import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {testOwnerProfile} from '../scripts/test-owner-notifications.mjs';

function fixture(){
 const installation=randomUUID(),origin='https://relay.example.invalid',owner='test-owner',email='owner@example.invalid';
 const expected=Object.fromEntries(Object.entries({installation,origin,owner,email}).map(([k,v])=>[k,createHash('sha256').update(v).digest('hex')]));
 const env={ARS_MANAGED_MAIL_BOOTSTRAP_ID:installation,ARS_MANAGED_MAIL_ORIGIN:origin,ARS_MANAGED_MAIL_STAGING:'true',ARS_MANAGED_MAIL_STAGING_ENROLLMENT:'true'};
 for(const key of ['ACTIVATION','DELIVERY','RECOVERY','RENEWAL','CUSTOMER_VERIFICATION'])env['ARS_MANAGED_MAIL_STAGING_'+key]='false';
 const input={env,version:'1.0.35',installed:true};
 return {expected,input,profile:testOwnerProfile(input,expected),identity:{installationId:installation,ownerId:owner,email}};
}
test('owner preview requires this installed release and the entire isolated enrollment profile',()=>{
 const {expected,input,profile}=fixture();
 assert.ok(profile);
 assert.equal(testOwnerProfile(input),null);
 for(const change of [{version:'1.0.32'},{installed:false},{version:'1.0.34'}])
  assert.equal(testOwnerProfile({...input,...change},expected),null);
 for(const [key,value] of Object.entries(input.env)){
  for(const changed of [undefined,value==='false'?'true':'false'])
   assert.equal(testOwnerProfile({...input,env:{...input.env,[key]:changed}},expected),null,key);
 }
});
test('verification alone, legacy confirmation and unrelated proof cannot activate owner TEST delivery',()=>{
 const {profile,identity}=fixture();
 const confirmation='ACTIVATE NEW MANAGED NOTIFICATIONS';
 for(const body of [null,{}, {confirmation},{ownerTestDelivery:true},{confirmation,ownerTestDelivery:'true'}])assert.equal(profile.consent(body),false);
 assert.ok(profile.consent({confirmation,ownerTestDelivery:true}));
 assert.ok(profile.account(identity.email));
 assert.equal(profile.account('another@example.invalid'),false);
 const proof={...identity,state:'verified-staging'};
 assert.ok(profile.proof(proof));
 for(const change of [{state:'not-confirmed'},{installationId:randomUUID()},{ownerId:'other'}])assert.equal(profile.proof({...proof,...change}),false);
});
test('only the new consent revision and the exact protected owner binding can submit',()=>{
 const {profile,identity}=fixture();
 const row={transport:'managed',revision:profile.revision,email:identity.email};
 const binding={...identity,ownerRevision:row.revision};
 assert.ok(profile.selected(row)&&profile.bound(binding));
 for(const change of [{transport:'smtp'},{revision:identity.installationId},{email:'other@example.invalid'}])
  assert.equal(profile.selected({...row,...change}),false);
 for(const key of Object.keys(binding))assert.equal(profile.bound({...binding,[key]:randomUUID()}),false);
});
