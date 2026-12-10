import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import {inflateSync} from 'node:zlib';
import {buildCustomerQuotationReport,buildCustomerMonthlyStatementReport,customerPdfAttachment} from '../backend/services/customerEmailDocuments.mjs';
const {renderBusinessReportPdf}=await tsImport('../src/utils/businessReportPdf.ts',import.meta.url);
const brand={name:'ARS Distributors',address:'Galgamuwa',phone:'0770000000'};
function pages(pdf){return Array.from(pdf.toString('latin1').matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g),m=>{try{return Array.from(inflateSync(Buffer.from(m[1],'latin1')).toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g),r=>Array.from(r[1].matchAll(/<([\da-f]+)>/gi),x=>Buffer.from(x[1],'hex').toString('latin1')).join('')).join(' ');}catch{return '';}}).filter(Boolean);}
test('server PDF quotation and statement use shared numbered layout and complete rows',async()=>{
 const quote=buildCustomerQuotationReport({customerName:'CI Hardware',quoteNumber:'QTN-CI',day:'2026-12-10',validUntil:null,subtotal:100,discountAmount:0,tax:0,total:100,items:[{lineMathVersion:1,productName:'Hammer',sellingUnitLabel:'Box',quantity:1,sellingPrice:100,discount:0}]});
 const statement=buildCustomerMonthlyStatementReport({from:'2026-11-01',to:'2026-11-30',opening:0,debit:80,credit:0,closing:80,entries:Array.from({length:80},(_,i)=>({day:'2026-11-01',kind:'Credit invoice',reference:'INV-'+String(i+1).padStart(3,'0'),debit:1,credit:0,balance:i+1}))},'CI Hardware');
 for(const report of [quote,statement]){
  const pdf=await renderBusinessReportPdf(report,brand,null);assert.equal(customerPdfAttachment(pdf,report.filename).content,pdf);const p=pages(pdf);
  assert.ok(p.length>=1);p.forEach((v,i)=>{assert.ok(v.includes('Powered by RS Nextward'));assert.ok(v.includes('Page '+(i+1)+' of '+p.length));});
  if(report===statement){assert.ok(p.length>1);for(let i=1;i<=80;i++){const id='INV-'+String(i).padStart(3,'0');assert.equal(p.filter(page=>page.includes(id)).length,1,'Expected one page with '+id);}p.forEach(page=>{assert.ok(page.includes('ARS Distributors'));assert.ok(page.includes('Reference'));});}else assert.ok(p.join(' ').includes('Hammer'));
 }
});
