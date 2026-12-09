import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {invoiceReceivableCents,readInvoiceReturnReduction}=await tsImport('../backend/returnAwareReceivables.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('invoice collections and return credits conserve the outstanding balance',()=>{
 let cases=0;
 for(let total=0;total<=40;total++)for(let paid=0;paid<=total;paid++)for(let returned=0;returned<=total-paid;returned++){
  assert.equal(invoiceReceivableCents(total,paid,returned)+paid+returned,total);cases++;
 }
 assert.equal(cases,12341);
 for(const values of [[100,50,51],[100,101,0],[100,-1,0],[100,0,-1],[100,1.5,0]])assert.throws(()=>invoiceReceivableCents(...values),/reconciliation/);
});
test('linked sales return reductions require consistent unreversed evidence',async()=>{
 const calls=[];let row={reduction:'10.13',last_day:'2026-01-01',invalid_count:0};
 const c={query:async(sql,args)=>{calls.push({sql,args});return {rows:[row]};}};
 assert.equal(await readInvoiceReturnReduction(c,'shop-a','customer-a','invoice-a','2026-01-02'),1013);
 assert.deepEqual(calls[0].args,['shop-a','customer-a','invoice-a']);
 assert.match(calls[0].sql,/r.customer_id IS DISTINCT FROM \$2/);
 assert.match(calls[0].sql,/j.id=r.journal_id/);
 assert.match(calls[0].sql,/v.source_kind='Reversal'/);
 row={...row,invalid_count:1};
 await assert.rejects(readInvoiceReturnReduction(c,'shop-a','customer-a','invoice-a','2026-01-02'),/history requires reconciliation/);
 row={...row,invalid_count:0,last_day:'2026-01-03'};
 await assert.rejects(readInvoiceReturnReduction(c,'shop-a','customer-a','invoice-a','2026-01-02'),/precedes/);
});
test('supplier report accounts for return credits and refunds separately without double counting',()=>{
 const s=read('backend/payableAging.ts');
 assert.match(s,/SUM\(l.supplier_credit\) AS credit/);
 assert.match(s,/SUM\(f.amount\) AS refunded/);
 assert.match(s,/o.total-COALESCE\(p.paid,0\)-COALESCE\(rc.credit,0\)\+COALESCE\(rf.refunded,0\)/);
 assert.match(s,/return_review AS/);
 assert.match(s,/v.source_kind='Reversal'/);
 assert.match(s,/m.amount=f.amount AND m.effective_date=f.refund_date/);
 assert.match(s,/o.outstanding<>0 OR o.total<=0 OR o.paid<0 OR o.return_requires_review/);
 assert.match(s,/l.bucket<>'Review'/);
 assert.match(s,/CASE WHEN o.status='Received'/);
});
test('receivable aging retains review rows even when outstanding is zero',()=>{
 const s=read('backend/receivableAging.ts');
 assert.match(s,/t.customer_id IS DISTINCT FROM r.customer_id/);
 assert.match(s,/v.source_kind='Reversal'/);
 assert.match(s,/CASE WHEN i.return_requires_review OR i.outstanding<0/);
 assert.match(s,/WHERE i.outstanding<>0 OR i.total<=0 OR i.paid<0 OR i.return_requires_review/);
 assert.match(s,/FALSE AS return_requires_review/);
});
