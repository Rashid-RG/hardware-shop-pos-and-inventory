import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';
const {invoiceReceivableCents,readInvoiceReturnReduction}=await tsImport('../backend/returnAwareReceivables.ts',import.meta.url);
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('return credit reduces debt separately from actual payments',()=>{
 assert.equal(invoiceReceivableCents(10000,2500,3000),4500);
 assert.equal(invoiceReceivableCents(10000,2500,7500),0);
 assert.equal(invoiceReceivableCents(10000,0,0),10000);
 assert.throws(()=>invoiceReceivableCents(10000,9000,2000),/reconciliation/);
 assert.throws(()=>invoiceReceivableCents(10000,-1,0),/reconciliation/);
 assert.throws(()=>invoiceReceivableCents(10000,1.5,0),/reconciliation/);
});
test('return lookup is scoped and prevents backdated collection',async()=>{
 const client={query:async(sql,args)=>{assert.deepEqual(args,['s','c','i']);assert.match(sql,/r.shop_id=\$1 AND r.invoice_id=\$3/);assert.match(sql,/r.customer_id IS DISTINCT FROM \$2/);return {rows:[{reduction:'12.34',last_day:'2026-12-01',invalid_count:0}]};}};
 assert.equal(await readInvoiceReturnReduction(client,'s','c','i','2026-12-02'),1234);
 await assert.rejects(readInvoiceReturnReduction(client,'s','c','i','2026-11-30'),/precedes/);
});
test('collection and report paths preserve original totals and distinguish credits',()=>{
 const db=read('backend/db.ts'),fifo=read('backend/fifoCollections.ts'),aging=read('backend/receivableAging.ts'),receipt=read('src/utils/arsPaymentReceiptPdf.ts');
 assert.match(db,/invoiceReceivableCents\(invoiceTotalCents,invoicePaidCents,invoiceReturnCents\)/);
 assert.match(db,/invoiceTotalCents-invoicePaidCents-invoiceReturnCents-paidNow/);
 assert.match(fifo,/SUM\(receivable_reduction\)/);
 assert.match(aging,/t.total-COALESCE\(p.paid,0\)-COALESCE\(r.reduction,0\)/);
 assert.match(receipt,/Sales return credit/);
});
