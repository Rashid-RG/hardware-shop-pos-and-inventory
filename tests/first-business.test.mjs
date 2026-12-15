import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {firstBusiness} from '../src/utils/firstBusiness.ts';

const input={name:'  Hilltop Hardware ',address:' Sample Road ',phone:' +94 11 000 0000 ',invoicePrefix:'hill-inv'};
test('first business keeps only contact and invoice settings, never roles or branch overrides',()=>{
 assert.deepEqual(firstBusiness({...input,role:'Super Admin',shopId:'another',taxRate:999,logoUrl:'https://invalid.invalid'}),
 {name:'Hilltop Hardware',address:'Sample Road',phone:'+94 11 000 0000',invoicePrefix:'HILL-INV'});
 assert.equal(firstBusiness({...input,name:'කඩය',phone:'',address:''}).name,'කඩය');
});
test('invalid business data fails before submission',()=>{
 for(const bad of [null,[],{},...[
  {name:'  '},{name:'a'.repeat(151)},{name:'two\nlines'},{address:'a'.repeat(251)},{phone:'sample'},
  {invoicePrefix:'../../bad'},{invoicePrefix:'a--b'},{invoicePrefix:''},{invoicePrefix:'a'.repeat(17)}].map(a=>({...input,...a}))]){
   assert.throws(()=>firstBusiness(bad));
 }
});
test('registration and login use approved RS Nextward wordmark, not placeholder lettering',async()=>{
 const {tsImport}=await import('tsx/esm/api');
 const {ProductBrand}=await tsImport('../src/components/BusinessBrand.tsx',import.meta.url);
 const {rsNextwardLogoDataUrl}=await tsImport('../src/utils/rsNextwardPrintLogo.ts',import.meta.url);
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 for(const dark of [false,true]){
  const html=renderToStaticMarkup(createElement(ProductBrand,{dark,featured:true}));
  assert.ok(html.includes(rsNextwardLogoDataUrl));
  assert.match(html,/alt="RS Nextward"/);
  assert.match(html,/>ERP</);
 }
});
test('recovery does not submit new business settings and profile updates are within the first-owner transaction',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.ok(app.includes('...(!recoverOwner?{business:firstBusiness(business)}:{})'));
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8').split("app.post('/api/auth/setup-admin'")[1].split('client.release()')[0];
 let last=-1;
 for(const token of ['BEGIN','pg_advisory_xact_lock','SELECT 1 FROM users','if(business)','UPDATE store_settings','shop_profiles=$6::jsonb','result.rowCount!==1','INSERT INTO users','assertWriterBeforeCommit','COMMIT','db.settings=initialized']){
  assert.ok(server.indexOf(token)>last,token);last=server.indexOf(token);
 }
});

import {billContacts,contactHtml} from '../src/utils/billContacts.ts';
test('business contacts validate individually and print without empty rows',()=>{
 const shop=firstBusiness({...input,phone:'0110000000,0770000000,+94710000000',email:' sales@example.invalid '});
 assert.equal(shop.phone,'0110000000, 0770000000, +94710000000');
 assert.equal(shop.email,'sales@example.invalid');
 assert.equal(firstBusiness({...input,phone:',,0110000000'}).phone,'0110000000');
 for(const phone of ['0110000000,invalid','0110000000,0770000000,0770000001,0770000002','0123456789012345'])
   assert.throws(()=>firstBusiness({...input,phone}));
 assert.throws(()=>firstBusiness({...input,email:'no-at-sign'}));
 assert.deepEqual(billContacts(),[]);
 assert.deepEqual(billContacts('',shop.phone)[0].values,['011 000 0000','077 000 0000','+94 71 000 0000']);
 const html=contactHtml('<test>',shop.phone,shop.email,s=>s.replaceAll('<','&lt;'));
 assert.ok(!html.includes('<test>')&&html.includes('&lt;test>')&&html.includes(shop.email));
 assert.equal(html.split('<svg').length,4);
});
