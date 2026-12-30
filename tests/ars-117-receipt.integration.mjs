import {execFileSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {renderArsPaymentReceiptPdf} from '../src/utils/arsPaymentReceiptPdf.ts';
import {receiptNumber} from '../src/utils/receiptReference.ts';
for(const method of ['Cash','Cheque'])test('A4 receipt and '+method+' reprint retain original reference and balances',async()=>{
 const payment={id:'demo-payment-001-'+method,shopId:'demo',customerId:'c',customerName:'Sample Trading',amount:1000,date:'2026-11-02',paymentMethod:method,invoiceId:'i',
   note:method==='Cheque'?'Cheque 00123 / Sample Bank':'',receiptSnapshot:{invoiceNumber:'INV-001',invoiceTotal:3600,previousPayments:200,returnReduction:100,balanceAfter:2300}};
 const render=async()=>{
   const pdf=await renderArsPaymentReceiptPdf(payment,'ARS Distributors',null);
   return execFileSync('pdftotext',['-layout','-','-'],{input:pdf,encoding:'utf8'});
 };
 const text=await render();
 for(const v of [receiptNumber(payment.id),payment.id,payment.customerName,method,payment.note,'INV-001','3,600.00','2,300.00','1,000.00','100.00','Page 1 of 1'])assert.ok(text.includes(v),v);
 assert.equal(await render(),text);
});
