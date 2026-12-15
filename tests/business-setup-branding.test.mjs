import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32} from 'node:zlib';
import {setupLogo} from '../backend/setupLogo.mjs';
import {businessSeries,allocateInvoiceNumber} from '../backend/invoiceSeries.mjs';
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4AWMU0bD5n7IgigEADFEC18ZkeFYAAAAASUVORK5CYII=';
test('optional first business artwork accepts canvas PNG; rejects remote, corrupt, oversized or unbounded images',()=>{
 assert.equal(setupLogo(),'');
 assert.equal(setupLogo(image),image);
 const bad=Buffer.from(image.slice(22),'base64');
 bad.writeUInt32BE(641,16);
 bad.writeUInt32BE(crc32(bad.subarray(12,29)),29);
 for(const value of ['data:image/png;base64,'+bad.toString('base64'),null,{},'https://example.invalid/logo.png','/uploads/x.png','data:image/svg+xml;base64,QQ==',image.slice(0,-8),image.replace('D0In','D1In'),image+'a'.repeat(30000)])
   assert.throws(()=>setupLogo(value),/business logo/);
});
test('only new profiles change invoice series; missing or ambiguous branch cannot borrow a series',async()=>{
 const old={id:'main',invoicePrefix:'SL-INV'};
 assert.equal(businessSeries([old],'main'),'ARS-INV');
 const a={...old,profileInvoiceSeries:true,invoicePrefix:'HILL-INV'};
 const b={...a,id:'second',invoicePrefix:'SHOP2'};
 assert.equal(businessSeries([a,b],'second'),'SHOP2');
 assert.throws(()=>businessSeries([a,b],'missing'));
 assert.throws(()=>businessSeries([a,a],'main'));
 for(const invoicePrefix of ['','A--A','../x','X'.repeat(17)])assert.throws(()=>businessSeries([{...a,invoicePrefix}],'main'));
 const allocate=profiles=>allocateInvoiceNumber({query:async sql=>({rows:sql.includes('SELECT shop_profiles')?[{shop_profiles:profiles}]:[{last_number:'10010'}]})},'main','2026-12-31T20:00:00Z');
 assert.equal(await allocate([old]),'ARS-INV-27-10010');
 assert.equal(await allocate([a,b]),'HILL-INV-27-10010');
});
test('invoice header preview uses the supplied logo and escapes the business contact',async()=>{
 const {tsImport}=await import('tsx/esm/api');
 const {default:Editor}=await tsImport('../src/components/BusinessLogoEditor.tsx',import.meta.url);
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const html=renderToStaticMarkup(createElement(Editor,{id:'setup-logo-upload',name:'Shop & Co',address:'<Main>',phone:'0112223333',logo:image,busy:false,setup:true}));
 for(const value of [image,'Invoice header preview','Shop &amp; Co','&lt;Main&gt;','0112223333','Remove logo'])assert.ok(html.includes(value));
 assert.doesNotMatch(html,/ARS Distributors|Save Company Profile/);
});
