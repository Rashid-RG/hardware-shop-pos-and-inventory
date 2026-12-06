import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertNoPriorPartialSalesReturn,assertNoPendingCustomerChequesForPartialReturn} from '../backend/salesReturnProtection.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const mock=(rowCount)=>({query:async(sql,args)=>{assert.deepEqual(args,['shop-1','ref-1']);assert.match(sql,/shop_id=\$1/);return {rowCount};}});
test('full refund fails closed after a partial return',async()=>{
 await assert.rejects(assertNoPriorPartialSalesReturn(mock(1),'shop-1','ref-1'),/partial sales return/);
 await assertNoPriorPartialSalesReturn(mock(0),'shop-1','ref-1');
});
test('partial return rejects uncleared cheque exposure',async()=>{
 await assert.rejects(assertNoPendingCustomerChequesForPartialReturn(mock(1),'shop-1','ref-1'),/Resolve pending customer cheques/);
 await assertNoPendingCustomerChequesForPartialReturn(mock(0),'shop-1','ref-1');
 await assertNoPendingCustomerChequesForPartialReturn({query:async(sql)=>{assert.match(sql,/customer_id=\$2/);assert.match(sql,/status IN \('Received','Deposited'\)/);return {rowCount:0};}},'shop-1','ref-1');
});
test('transaction guards precede stock or cheque writes',()=>{
 const full=read('backend/db.ts').split('export const refundTransaction')[1];
 const partial=read('backend/salesReturns.ts');
 const cheque=read('backend/financialAccounts.ts').split('export async function registerCustomerChequeInTransaction')[1];
 assert.ok(full.indexOf('FOR UPDATE')<full.indexOf('await assertNoPriorPartialSalesReturn'));
 assert.ok(full.indexOf('await assertNoPriorPartialSalesReturn')<full.indexOf('const itemsRes'));
 assert.ok(partial.indexOf('await reconcileReturnReceivable')<partial.indexOf('await assertNoPendingCustomerChequesForPartialReturn'));
 assert.ok(partial.indexOf('await assertNoPendingCustomerChequesForPartialReturn')<partial.indexOf('await postJournal'));
 assert.ok(cheque.indexOf('FOR UPDATE')<cheque.indexOf('await readInvoiceReturnReduction'));
 assert.ok(cheque.indexOf('await readInvoiceReturnReduction')<cheque.indexOf('INSERT INTO ars_customer_cheques'));
 assert.match(cheque,/invoiceReceivableCents\(/);
 assert.match(cheque,/invoiceRemainingCents===undefined\|\|Math\.round\(Number\(pending\.rows\[0\]\.invoice_total\)\*100\)\+Math\.round\(amount\*100\)>invoiceRemainingCents/);
});
