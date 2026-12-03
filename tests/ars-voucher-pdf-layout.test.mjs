import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {renderArsPaymentReceiptPdf} from '../src/utils/arsPaymentReceiptPdf.ts';
import {renderArsHandoverVoucherPdf} from '../src/utils/arsHandoverVoucherPdf.ts';
import {renderArsDisbursementVoucherPdf} from '../src/utils/arsDisbursementVoucherPdf.ts';

function pageTexts(pdf){
 return Array.from(pdf.toString('latin1').matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g),stream=>{
  let source;try{source=inflateSync(Buffer.from(stream[1],'latin1')).toString('latin1');}catch{return null;}
  if(!/\bBT\b/.test(source)||!/\bTJ\b/.test(source))return null;
  return Array.from(source.matchAll(/\[([^\]]*)\]\s*TJ/g),row=>Array.from(row[1].matchAll(/<([\da-f]+)>/gi),run=>Buffer.from(run[1],'hex').toString('latin1')).join('')).join(' ');
 }).filter(s=>s!==null);
}
const company='ARS Distributors',contact={address:'Galgamuwa',phone:'076 013 0922'};
const common={id:'VOUCHER-TEST',date:'2026-11-30',amount:9800,recordedBy:'Test officer'};
const fixtures=[
 ['PAYMENT RECEIPT',note=>renderArsPaymentReceiptPdf({...common,customerName:'Test buyer',paymentMethod:'Cash',note},company,null,contact)],
 ['CASH HANDOVER VOUCHER',note=>renderArsHandoverVoucherPdf({...common,employeeName:'Test representative',fromAccount:'Rep cash',toAccount:'Main cash',requestedAt:common.date,confirmedAt:common.date,effectiveDate:common.date,confirmedBy:'Test officer',requestNote:note},company,null,contact)],
 ...[['Supplier Payment','SUPPLIER PAYMENT VOUCHER'],['Expense','EXPENSE PAYMENT VOUCHER'],['Supplier Refund','SUPPLIER REFUND RECEIPT'],['Import Charge Recovery','IMPORT CHARGE RECOVERY RECEIPT']].map(([kind,title])=>[title,note=>renderArsDisbursementVoucherPdf({...common,kind,payee:'Test payee',reference:'REF-123',method:'Cash',account:'Main cash',note},company,null,contact)])
];
for(const [title,render] of fixtures){
 test(title+' retains branding and page numbers on short and long documents',async()=>{
  for(const long of [false,true]){
   const note=long?'Recorded detail for audit purposes. '.repeat(180)+'FINAL-NOTE-END':'Short note.';
   const pdf=await render(note),pages=pageTexts(pdf);
   const count=(pdf.toString('latin1').match(/\/Type \/Page\b/g)||[]).length;
   assert.equal(pages.length,count);
   if(long)assert.ok(count>1);else assert.equal(count,1);
   assert.match(pages[0],new RegExp(title));
   assert.match(pages.join(' '),/9,800\.00/);
   if(long){
    // Remove only the verified repeating footer at the end of each page.
    // Text extraction inserts whitespace at line/page breaks, even inside
    // hyphenated words. Compare the complete note after removing that layout.
    const body=pages.map((page,i)=>{
     const footer='ARS Distributors | Page '+(i+1)+' of '+count+' Powered by RS Nextward';
     assert.ok(page.trimEnd().endsWith(footer),'Expected footer at end of page');
     return page.trimEnd().slice(0,-footer.length);
    }).join(' ').replace(/\s+/g,'');
    const expected=note.replace(/\s+/g,'');
    assert.ok(body.includes(expected),'Complete note must survive pagination in original order');
    assert.equal((body.match(/Recordeddetailforauditpurposes\./g)||[]).length,180,'All note sentences must survive pagination');
   }
   pages.forEach((page,i)=>{
    assert.ok(page.includes('Page '+(i+1)+' of '+count));
    assert.ok(page.includes('Powered by RS Nextward'));
    assert.ok(page.replace(/ARS Distributors \| Page \d+ of \d+|Powered by RS Nextward/g,'').trim().length>0,'Footer-only page');
   });
  }
 });
}
