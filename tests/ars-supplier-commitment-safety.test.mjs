import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {remainingSupplierReturnCredit}=await tsImport('../backend/supplierRefunds.ts',import.meta.url);
const {assertSupplierOrderCommitment}=await tsImport('../backend/supplierAdvance.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('consumed supplier return credits never become refundable because of new advances',()=>{
 let count=0;
 for(let credit=0;credit<=30;credit++)for(let refunded=0;refunded<=credit;refunded++)for(let use=0;use<=40;use++){
  const left=remainingSupplierReturnCredit(BigInt(credit),BigInt(refunded),BigInt(use));
  assert.equal(left,BigInt(Math.max(credit-refunded-use,0)));count++;
 }
 assert.equal(count,20336);
 assert.equal(remainingSupplierReturnCredit(10000n,0n,10000n),0n);
 assert.throws(()=>remainingSupplierReturnCredit(100n,101n,0n),/reconciliation/);
 assert.throws(()=>remainingSupplierReturnCredit(100n,0n,-1n),/reconciliation/);
});
test('refund preview and posting both subtract possible receipt consumption',()=>{
 const s=read('backend/supplierRefunds.ts');
 assert.match(s,/j.posting_date >= \$3::date/);
 assert.match(s,/SUM\(l.credit\)/);
 assert.match(s,/j.source_kind='ReceiptBatch'/);
 assert.match(s,/validateSupplierRefund\(amount,b.advance,availableCredit,0n\)/);
 assert.match(s,/remainingSupplierReturnCredit\(credit,used,possibleReceiptUse\)/);
});
test('supplier order commitment check protects other issued cheques and uses exact numeric arithmetic',async()=>{
 let row={status:'Received',sufficient:true};const calls=[];
 const c={query:async(sql,args)=>{calls.push({sql,args});return {rows:[row]};}};
 await assertSupplierOrderCommitment(c,'shop','po','supplier',12.34,'current');
 assert.deepEqual(calls[0].args,['shop','po','supplier',12.34,'current']);
 assert.match(calls[0].sql,/q.status='Issued' AND \(\$5::text IS NULL OR q.id<>\$5\)/);
 assert.match(calls[0].sql,/SUM\(l.supplier_credit\)/);
 assert.match(calls[0].sql,/SUM\(f.amount\)/);
 assert.match(calls[0].sql,/>= \$4::numeric AS sufficient/);
 row={status:'Received',sufficient:false};
 await assert.rejects(assertSupplierOrderCommitment(c,'shop','po','supplier',12.34),/unreserved/);
 row={status:'Cancelled',sufficient:true};
 await assert.rejects(assertSupplierOrderCommitment(c,'shop','po','supplier',12.34),/unreserved/);
});
test('issuance and settlement use the same supplier order commitment check and lock order',()=>{
 const db=read('backend/db.ts'),fa=read('backend/financialAccounts.ts');
 const payment=db.slice(db.indexOf('export const insertSupplierPayment'),db.indexOf('export const insertSupplierPayment')+14000);
 const issue=fa.slice(fa.indexOf('export async function registerSupplierCheque'),fa.indexOf('export async function listSupplierCheques'));
 assert.match(payment,/assertSupplierOrderCommitment\(client,p.shopId,p.purchaseOrderId,p.supplierId,p.amount,chequeClearance\?\.chequeId\)/);
 assert.match(issue,/assertSupplierOrderCommitment\(client,shopId,purchaseOrderId,supplierId,amount\)/);
 assert.ok(issue.indexOf('FROM suppliers WHERE shop_id=$1 AND id=$2 FOR UPDATE')<issue.indexOf('FROM purchase_orders WHERE shop_id=$1'));
 assert.match(payment,/effective_date<=\$5::date/);
 assert.match(payment,/from_account_id=\$2 AND status='Pending'/);
 assert.match(payment,/ROLLBACK/);
});
