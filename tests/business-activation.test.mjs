import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {businessActivation} from '../backend/businessActivation.mjs';
import {licensePayload,licenseRequest} from '../scripts/business-license.mjs';

const id='rsn_biz_'+'1'.repeat(32);
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const issuer=publicKey.export({format:'der',type:'spki'}).toString('base64');
function issue(changes={}){
 const grant={...licenseRequest(id),serial:'9'.repeat(32),issuedAt:Date.now()-10000,expiresAt:Date.now()+600000,...changes};
 return {grant,signature:sign(null,licensePayload(grant),privateKey).toString('base64url')};
}
test('dedicated setup validates signed license locally and never replaces a valid grant',async t=>{
 const parent=await mkdtemp(join(tmpdir(),'rsn-activation-'));
 t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,id);await mkdir(root);
 const file=join(root,'license-test.json');
 const a=businessActivation(root,id,issuer);
 assert.deepEqual(await a.status(),{state:'missing'});
 assert.equal(businessActivation(root,null,issuer),null);
 assert.throws(()=>businessActivation(parent,id,issuer));
 assert.deepEqual(await businessActivation(root,id,'').activate(issue()),{state:'unavailable'});
 const first=issue();
 for(const [bad,state] of [
   [issue({businessId:'rsn_biz_'+'2'.repeat(32)}),'mismatch'],
   [issue({expiresAt:Date.now()-1000}),'expired'],
   [issue({issuedAt:Date.now()+30000}),'future'],
   [{...first,issuer},'invalid'],
   [{...first,signature:'bad'},'invalid'],
   [{...first,grant:{...first.grant,expiresAt:Date.now()+900000}},'invalid']]){
   assert.deepEqual(await a.activate(bad),{state});
   assert.deepEqual(await a.status(),{state:'missing'});
 }
 await writeFile(file,JSON.stringify(issue({expiresAt:Date.now()-1000})));
 assert.equal((await a.status()).state,'expired');
 await assert.rejects(a.activate(first,async()=>{throw Error('Writer changed');}),/Writer changed/);
 assert.equal((await a.status()).state,'expired');
 const expected={state:'verified',expiresAt:first.grant.expiresAt};
 assert.deepEqual(await a.activate(first),expected);
 assert.deepEqual(await businessActivation(root,id,issuer).status(),expected);
 assert.deepEqual(await a.activate(issue({expiresAt:Date.now()+700000})),expected);
 assert.deepEqual(JSON.parse(await readFile(file,'utf8')),first);
});
test('activation screens describe errors, keep login available and never display raw credentials',async()=>{
 const {tsImport}=await import('tsx/esm/api');
 const {BusinessActivation}=await tsImport('../src/components/BusinessActivation.tsx',import.meta.url);
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 for(const [state,phrase] of [['expired','expired'],['mismatch','another business'],['invalid','could not be verified'],['unavailable','Contact RS Nextward'],['missing','license file']]){
  const html=renderToStaticMarkup(createElement(BusinessActivation,{initial:{state,signature:'sensitive-value'}}));
  assert.ok(html.includes(phrase));
  assert.match(html,/Back to login/);
  assert.equal(html.includes('Choose license file'),state!=='unavailable');
  assert.doesNotMatch(html,/sensitive-value|type="password"/);
 }
});

test('renewal previews without writes, rejects replay and preserves the original on writer loss',async t=>{
 const parent=await mkdtemp(join(tmpdir(),'rsn-renew-'));
 t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,id);
 await mkdir(root);
 const pilot=businessActivation(root,id,issuer);
 const first=issue(),next=issue({serial:'7'.repeat(32),expiresAt:Date.now()+900000});
 await pilot.activate(first);
 const expected=first.grant.serial;
 const before=await pilot.subscription();
 assert.equal(before.serial,expected);
 assert.equal((await pilot.renewal(next,expected)).state,'preview');
 assert.deepEqual(await pilot.subscription(),before);
 for(const [bad,state] of [[first,'not-longer'],[issue({serial:'a'.repeat(32),expiresAt:Date.now()+10000}),'not-longer'],
  [issue({businessId:'rsn_biz_'+'2'.repeat(32)}),'mismatch'],[{...next,signature:'bad'},'invalid']])
  assert.equal((await pilot.renewal(bad,expected,async()=>assert.fail())).state,state);
 await assert.rejects(pilot.renewal(next,expected,async()=>{throw Error('writer lost');}),/writer lost/);
 assert.deepEqual(await pilot.subscription(),before);
 const saved=await pilot.renewal(next,expected,async()=>{});
 assert.equal(saved.serial,next.grant.serial);
 assert.deepEqual(await businessActivation(root,id,issuer).subscription(),saved);
 assert.equal((await pilot.renewal(next,expected,async()=>assert.fail())).state,'changed');
 await writeFile(join(root,'license-test.json'),JSON.stringify(issue({expiresAt:Date.now()-100})));
 assert.equal((await pilot.subscription()).state,'expired');
 assert.equal((await pilot.renewal(next,expected,async()=>{})).state,'verified');
});

test('customer renewal notifications cover warning and expiry boundaries',async()=>{
 const {tsImport}=await import('tsx/esm/api');
 const {subscriptionLabel}=await tsImport('../src/components/TestSubscription.tsx',import.meta.url);
 const now=Date.now();
 for(const [days,label] of [[31,'Active'],[30,'Expires in 30 days'],[1,'Expires within 24 hours'],[0,'Expired']])
  assert.equal(subscriptionLabel({state:'verified',expiresAt:now+days*86400000},now),label);
});
