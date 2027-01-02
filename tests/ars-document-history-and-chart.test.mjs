import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {buildReportChart}=await tsImport('../src/utils/reportChart.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('product report charts retain exact cents and support the new line sales header',()=>{
 for(const header of ['Revenue (LKR)','Line sales (LKR)']){
  const chart=buildReportChart({headers:['Product',header],rows:[['Bolts',0.1],['Bolts',0.2],['Nuts',0.29]]});
  assert.equal(chart.label,header);
  assert.deepEqual(chart.points,[{name:'Bolts',value:0.3},{name:'Nuts',value:0.29}]);
  if(header==='Line sales (LKR)')assert.match(chart.title,/before invoice discounts/);
 }
 assert.equal(buildReportChart({headers:['Product','Estimated profit (LKR)'],rows:[['Bolts',10]]}),null);
});
test('historical invoice tax display uses saved tax rather than current rate',()=>{
 const pdf=read('src/utils/arsInvoicePdf.ts'),pos=read('src/components/POSView.tsx');
 assert.match(pdf,/\['Tax \(saved amount\)', formatMoney\(tx.tax \|\| 0\)\]/);
 assert.doesNotMatch(pdf,/contact\?\.taxRate|taxRate\.toFixed|taxRate\.toLocaleString/);
 assert.match(pdf,/Number\(tx.tax \|\| 0\) > 0 && company\?\.vatRegistrationNo/);
 const preview=read('src/components/SavedInvoice.tsx');
 assert.match(pos,/<SavedInvoice tx=\{receiptModel\}/);
 assert.match(preview,/<dt>Tax \(saved amount\)<\/dt><dd>\{rupees\(tx.tax\)\}/);
 assert.doesNotMatch(preview,/taxConfig|taxRate/);
 assert.match(pos,/const taxRate=activeShopProfile\?\.taxRate\?\?taxConfig\.taxRate/);
  assert.match(pos,/invoiceTotals\(subtotal, taxRate, cashDiscount\)/);
});
test('receipt separates the current customer account from immutable issue-time amounts',()=>{
 const s=read('src/components/POSView.tsx');
 assert.match(s,/receiptRemainingBalance = receiptPaymentArrangement\?\.outstandingAtIssue\?\?null/);
 assert.match(s,/receiptCurrentPayment = receiptPaymentArrangement\?\.received\?\?null/);
 assert.match(s,/issueAmounts\(receiptModel\)/);
 assert.doesNotMatch(s,/receiptOutstandingBalance \+ Number\(receiptModel.total/);
 assert.match(s,/receiptRemainingBalance===null\?'Not recorded':formatMoney\(receiptRemainingBalance\)/);
 assert.match(s,/receiptCurrentPayment===null\?'Not recorded':formatMoney\(receiptCurrentPayment\)/);
 assert.match(s,/Current customer balance/);
 assert.match(s,/receiptCustomerRecord\?formatMoney\(receiptOutstandingBalance\):'Not available'/);
});
test('continuous form page dimensions and existing footer reserve remain intact',()=>{
 const s=read('src/utils/arsInvoicePdf.ts');
 assert.match(s,/continuous \? mm\(240\)/);
 assert.match(s,/continuous \? mm\(270\)/);
 assert.match(s,/footerY = continuous \? pageHeight - mm\(22\)/);
 assert.match(s,/const finalItemBottom=footerY-summaryHeight/);
 assert.match(s,/doc.switchToPage\(range.start \+ page\)/);
});
