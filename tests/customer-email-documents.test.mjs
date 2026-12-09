import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCustomerQuotationReport,buildCustomerMonthlyStatementReport,customerPdfAttachment} from '../backend/services/customerEmailDocuments.mjs';
import {customerQuotationEmail} from '../backend/services/businessEmail.mjs';
const q={customerName:'ABC Hardware',quoteNumber:'QTN-1001',day:'2026-12-10',validUntil:'2026-12-31',subtotal:180,discountAmount:10,tax:0,total:170,items:[{lineMathVersion:1,productName:'Hammer',sellingUnitLabel:'Box',quantity:2,sellingPrice:100,discount:10,discountAmount:0}]};
const s={from:'2026-11-01',to:'2026-11-30',opening:100,debit:50,credit:40,closing:110,entries:[{day:'2026-11-05',kind:'Credit invoice',reference:'10010',debit:50,credit:0,balance:150},{day:'2026-11-09',kind:'Credit repayment',reference:'PAY-1',debit:0,credit:40,balance:110}]};
test('quotation report reconciles quantities, money and selling units',()=>{
 const r=buildCustomerQuotationReport(q);assert.deepEqual(r.rows,[[1,'Hammer','Box',2,100,'10% / 0.00',180]]);
 assert.equal(r.summary.at(-1).value,'170.00');assert.match(r.period,/not an invoice/);
 assert.throws(()=>buildCustomerQuotationReport({...q,total:171}));assert.throws(()=>buildCustomerQuotationReport({...q,items:[{...q.items[0],lineMathVersion:0}]}));
});
test('monthly statement includes exact running balances without a summed balance row',()=>{
 const r=buildCustomerMonthlyStatementReport(s,'ABC Hardware');assert.deepEqual(r.rows[1],['2026-11-09','Credit repayment','PAY-1',0,40,110]);
 assert.equal(r.summary.at(-1).value,'110.00');assert.match(r.period,/not necessarily the current amount due/);
 assert.throws(()=>buildCustomerMonthlyStatementReport({...s,closing:111},'ABC Hardware'));assert.throws(()=>buildCustomerMonthlyStatementReport({...s,to:'2026-11-29'},'ABC Hardware'));
});
test('only bounded PDFs with safe filenames are attachable; email wording is accurate',()=>{
 const pdf=Buffer.from('%PDF-1.4\n%%EOF\n');assert.equal(customerPdfAttachment(pdf,'Quotation-QTN-1001').filename,'Quotation-QTN-1001.pdf');
 for(const [bytes,file] of [[Buffer.from('bad'),'valid'],[pdf,'../invalid'],[Buffer.from('%PDF-1.4\nbroken'),'valid']])assert.throws(()=>customerPdfAttachment(bytes,file));
 assert.match(customerQuotationEmail({...q,attached:true}).text,/detailed quotation PDF attached/);assert.doesNotMatch(customerQuotationEmail(q).text,/PDF attached/);
});
