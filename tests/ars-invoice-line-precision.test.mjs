import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {lineRevenue,lineProfit,saleProfit} from '../src/utils/reporting.ts';
import {invoiceLinePricing,moneyTimesQuantity,sumMoney,validStoredMoney,savedInvoiceLinePricing} from '../src/utils/invoiceTotals.ts';
const files=Object.fromEntries(["server.ts","backend/db.ts","src/components/POSView.tsx","src/components/QuotationView.tsx","src/utils/arsInvoicePdf.ts"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
test('line pricing matches 42000 independent cent cases and saved-field reproduction',()=>{
 for(let price=1;price<=300;price++)for(const quantity of [1,2,3,12,27])for(const basis of [0,1,250,3333,5000,9999,10000])for(const fixed of [0,1,27,3000]){
  const gross=BigInt(price*quantity),adjusted=(gross*BigInt(10000-basis)+5000n)/10000n;
  const discount=BigInt(fixed)>adjusted?adjusted:BigInt(fixed);
  const actual=invoiceLinePricing(price/100,quantity,basis/100,fixed/100);
  assert.equal(Math.round(actual.lineTotal*100),Number(adjusted-discount));
  assert.equal(Math.round(actual.rupeeDiscount*100),Number(discount));
  assert.equal(Math.round(actual.lineDiscountTotal*100),Number(gross-adjusted+discount));
  assert.deepEqual(invoiceLinePricing(price/100,quantity,actual.percentDiscount,actual.rupeeDiscount),actual);
 }
});
test('half-cent net, capped discount and shared unit cost remain stable',()=>{
 assert.equal(invoiceLinePricing(13.25,1,50).lineTotal,6.63);
 assert.equal(invoiceLinePricing(0.01,1,50,1).rupeeDiscount,0.01);
 assert.equal(invoiceLinePricing(0.01,1,50,1).lineTotal,0);
 assert.equal(moneyTimesQuantity(3.335,3),10.01);
 assert.equal(moneyTimesQuantity(350.25,12),4203);
 assert.equal(sumMoney([0.1,0.2,0.3]),0.6);
 assert.equal(validStoredMoney(9999999999.99),true);
 assert.equal(validStoredMoney(10000000000),false);
 assert.equal(validStoredMoney(1.131),false);
 assert.equal(validStoredMoney(1.13),true);
});
test('new document lines reconcile and legacy reprint arithmetic is retained',()=>{
 const item={sellingPrice:13.25,quantity:1,discount:50,discountAmount:0};
 assert.equal(savedInvoiceLinePricing(item,1).lineTotal,6.63);
 assert.equal(savedInvoiceLinePricing(item).lineTotal,6.625);
 const lines=[invoiceLinePricing(500.25,3,7.25,0.11),invoiceLinePricing(6000,2,5,10)];
 const subtotal=sumMoney(lines.map(l=>l.lineTotal));
 const gross=sumMoney(lines.map(l=>l.gross));
 assert.equal(sumMoney([subtotal,...lines.map(l=>l.lineDiscountTotal)]),gross);
});
test('new checkout and quotation paths share math and guard financial writes',()=>{
 const [server,db,pos,quote,pdf]=Object.values(files);
 assert.match(server,/const pricing=invoiceLinePricing\(unitSellingPrice,quantity,discountPct/);
 assert.match(server,/subtotal = sumMoney\(\[subtotal,lineTotal\]\)/);
 assert.match(server,/discountAmount: lineDiscountAmount,/);
 assert.match(server,/lineMathVersion:1/);
 assert.match(server,/lineSubtotal=sumMoney\(\[lineSubtotal,pricing.lineTotal\]\)/);
 assert.match(server,/wholesaleMeta:q.items.every\(line=>line.lineMathVersion===1\)/);
 assert.match(db,/Invoice line amounts or totals do not reconcile to stored precision/);
 assert.ok(db.indexOf("Invoice line amounts or totals do not reconcile to stored precision")<db.indexOf("const sharedSnapshots = new Map"));
 assert.match(db,/Quotation arithmetic version changed/);
 assert.match(pos,/return invoiceLinePricing\(unitPrice,item.quantity,lineDiscount\(item.product.saleRules,baseCount\(item\),item.discount\),item.discountAmount\)/);
 assert.match(pos,/<SavedInvoice tx=\{receiptModel\}/);
 const preview=readFileSync(new URL('../src/components/SavedInvoice.tsx',import.meta.url),'utf8');
 assert.match(preview,/savedInvoiceLinePricing\(item,tx.wholesaleMeta\?\.lineMathVersion\)/);
 assert.match(quote,/sumMoney\(quoteItems.map\(item=>invoiceLinePricing/);
 assert.match(pdf,/lineMathVersion===1\?savedInvoiceLinePricing\(item,1\).lineTotal:Math.round/);
});

test('marked sales revenue and margin use the same per-line cents without changing legacy margin',()=>{
 const item={productId:'p',sellingPrice:13.25,quantity:1,discount:50,discountAmount:0,costPrice:3.50};
 const tx={items:[item,item],discountAmount:0.01,status:'Completed',wholesaleMeta:{lineMathVersion:1}};
 const costs=new Map();
 assert.equal(lineRevenue(item,1),6.63);
 assert.equal(lineProfit(item,costs,1),3.13);
 assert.equal(saleProfit(tx,costs),6.25);
 assert.equal(lineRevenue(item),6.625);
 assert.equal(saleProfit({...tx,status:'Refunded'},costs),0);
});
