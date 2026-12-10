import test from 'node:test';
import assert from 'node:assert/strict';
import {savedCustomerLineCents,reconcileCustomerDocumentTotals} from '../backend/services/customerDocumentMath.mjs';
import {buildCustomerQuotationReport,buildCustomerMonthlyStatementReport,customerPdfAttachment} from '../backend/services/customerEmailDocuments.mjs';
const items=[{lineMathVersion:1,productName:'Hammer',sellingUnitLabel:'Box',quantity:2,sellingPrice:100,discount:10,discountAmount:5},{lineMathVersion:1,productName:'Tile',sellingUnitLabel:'Piece',quantity:3,sellingPrice:0.05,discount:10,discountAmount:0}];
const q={customerName:'ABC Hardware',quoteNumber:'QTN-1001',day:'2026-12-10',validUntil:null,subtotal:175.14,discountAmount:10,tax:5,total:170.14,items,wholesaleMeta:{lineMathVersion:1}};
test('box and piece lines use exact decimal half-up rounding and both discounts',()=>{
 assert.equal(savedCustomerLineCents(items[0]),17500n);
 assert.equal(savedCustomerLineCents(items[1]),14n);
 for(const kind of ['invoice','quotation'])assert.deepEqual(reconcileCustomerDocumentTotals(q,kind),{subtotal:175.14,discountAmount:10,tax:5,total:170.14});
 const report=buildCustomerQuotationReport(q);
 assert.deepEqual(report.rows.map(r=>[r[2],r[6]]),[['Box',175],['Piece',0.14]]);
 assert.equal(report.summary.at(-1).value,'170.14');
});
test('modern document rejects incorrect totals and discounts even when gross arithmetic appears balanced',()=>{
 for(const patch of [{total:170.15},{subtotal:175.13,total:170.13},{discountAmount:176,total:4.14},{tax:-1,total:164.14},{items:[{...items[0],discount:101},items[1]]},{items:[{...items[0],discountAmount:181},items[1]]},{items:[{...items[0],quantity:1.5},items[1]]},{items:[{...items[0],sellingPrice:100.001},items[1]]}]){
  assert.throws(()=>reconcileCustomerDocumentTotals({...q,...patch},'quotation'));
  assert.throws(()=>buildCustomerQuotationReport({...q,...patch}));
 }
 assert.throws(()=>reconcileCustomerDocumentTotals({...q,wholesaleMeta:null},'invoice'));
 assert.throws(()=>reconcileCustomerDocumentTotals({...q,items:[{...items[0],discountAmount:undefined},items[1]]},'invoice'));
 assert.throws(()=>reconcileCustomerDocumentTotals({...q,items:[{...items[0],lineMathVersion:0},items[1]]},'quotation'));
});
test('statement report validates every running balance and attachment framing',()=>{
 const s={from:'2026-11-01',to:'2026-11-30',opening:100,debit:50,credit:40,closing:110,entries:[{day:'2026-11-05',kind:'Credit invoice',reference:'10010',debit:50,credit:0,balance:150},{day:'2026-11-09',kind:'Credit repayment',reference:'PAY-1',debit:0,credit:40,balance:110}]};
 assert.equal(buildCustomerMonthlyStatementReport(s,'ABC Hardware').summary.at(-1).value,'110.00');
 assert.throws(()=>buildCustomerMonthlyStatementReport({...s,entries:[{...s.entries[0],balance:149},s.entries[1]]},'ABC Hardware'));
 assert.throws(()=>buildCustomerMonthlyStatementReport({...s,closing:111},'ABC Hardware'));
 assert.equal(customerPdfAttachment(Buffer.from('%PDF-1.4\n%%EOF\n'),'Statement-2026-11').filename,'Statement-2026-11.pdf');
 assert.throws(()=>customerPdfAttachment(Buffer.from('%PDF-1.4\ntruncated'),'Statement-2026-11'));
});
