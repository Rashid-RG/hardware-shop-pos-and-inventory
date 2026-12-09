import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["server.ts","backend/db.ts","src/components/POSView.tsx","src/components/QuotationView.tsx"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const [server,db,pos,quote]=Object.values(files);
test('new invoice and quotation persist the actual applied invoice-wide discount',()=>{
 const sale=server.slice(server.indexOf("app.post('/api/transactions',"),server.indexOf("app.post('/api/transactions/:id/print'"));
 assert.match(sale,/const appliedDiscount=appliedInvoiceDiscount\(subtotal,requestedInvoiceDiscount\)/);
 assert.match(sale,/invoiceTotals\(subtotal, shopProfile\?\.taxRate \?\? db.settings.taxRate, appliedDiscount\)/);
 assert.match(sale,/discountAmount: appliedDiscount,/);
 assert.match(sale,/const expectedAmount = moneyPercent\(subtotal, percent\)/);
 assert.match(sale,/roundMoney\(Number\(discountAmount \?\? 0\)\) !== expectedAmount/);
 const quotation=server.slice(server.indexOf("app.post('/api/quotations',"),server.indexOf("app.post('/api/quotations/:id/convert'"));
 assert.match(quotation,/const appliedDiscount=appliedInvoiceDiscount\(lineSubtotal,discountAmount\)/);
 assert.match(quotation,/items:normalizedItems,subtotal,tax,discountAmount:appliedDiscount,total/);
 assert.match(quotation,/quotation\.subtotal,quotation\.tax,quotation\.discountAmount/);
 assert.match(pos,/const cashDiscount = appliedInvoiceDiscount\(subtotal,/);
 assert.match(pos,/moneyPercent\(subtotal, Math.min\(100, normalizedDiscountInput\)\)/);
 assert.match(quote,/discountAmount: effectiveQuoteDiscount/);
 assert.match(quote,/effectiveQuoteDiscount\.toFixed\(2\)/);
});
test('credit limit admits valid decimal amounts but rejects fractional cents and invalid values',async()=>{
 const start=db.indexOf('export const updateCustomerCreditLimit =');
 const source=db.slice(start,db.indexOf('export const addCustomerCreditPayment',start)).replace('export const','const').replace(/: string|: number/g,'');
 let writes=[];
 const update=new Function('pool',source+'\nreturn updateCustomerCreditLimit;')({query:async(sql,values)=>{writes.push(values);return {rowCount:1}}});
 for(const n of [0,0.01,1.13,80.3,1000.15])await update('c','shop',n);
 assert.equal(writes.length,5);
 for(const n of [-1,NaN,Infinity,1.131,0.005]){
  await assert.rejects(()=>update('c','shop',n),/Invalid credit limit/);
 }
 assert.equal(writes.length,5);
});
