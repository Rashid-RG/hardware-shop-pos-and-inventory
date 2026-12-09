import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {assertUnreversedSaleJournals}=await tsImport('../backend/salesReturnReconciliation.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const db=read('backend/db.ts'),reconcile=read('backend/salesReturnReconciliation.ts'),mixed=read('backend/mixedCheckoutRefund.ts');
const refund=db.slice(db.indexOf('export const refundTransaction'),db.indexOf('export async function allocateTradeDocumentNumber'));
test('credit cancellation reserves pending cheques across the entire customer account',()=>{
 const q=refund.match(/SELECT credit_balance-COALESCE\(\(SELECT SUM\(amount\) FROM ars_customer_cheques[^"]+/)?.[0];
 assert.ok(q);assert.match(q,/shop_id=\$1 AND customer_id=\$2 AND status IN \('Received','Deposited'\)/);
 assert.ok(!q.includes('invoice_id'));assert.match(q,/>=\$3::numeric AS sufficient/);
 assert.match(refund,/if \(!exposure\?\.sufficient\)/);
 assert.ok(refund.indexOf('if (!exposure?.sufficient)')<refund.indexOf('credit_balance = credit_balance - $2'));
});
test('ordinary invoice refunds exclude future funds, issued cheques and pending handovers',()=>{
 const q=refund.match(/SELECT \(SELECT COALESCE\(SUM\(amount\),0\) FROM ars_financial_movements[^\x60]+/)?.[0];
 assert.ok(q);
 assert.match(q,/effective_date<=\(NOW\(\) AT TIME ZONE 'Asia\/Colombo'\)::date/);
 assert.match(q,/bank_account_id=\$2 AND status='Issued'/);
 assert.match(q,/from_account_id=\$2 AND status='Pending'/);
 assert.match(refund,/account\.rows\[0\]\.kind!==\(tx\.payment_method==='Cash'\?'Office Cash':'Bank'\)/);
 assert.ok(refund.indexOf('if(!balance.rows[0]?.sufficient)')<refund.indexOf("'Invoice Refund',$5"));
 assert.match(refund,/ROLLBACK/);
});
test('reversal protection scopes all source IDs to the shop and rejects reversed journals',async()=>{
 const calls=[];const c={query:async(sql,args)=>{calls.push({sql,args});return {rowCount:1};}};
 await assert.rejects(assertUnreversedSaleJournals(c,'shop-1',['sale-1','collection-1']),/Reversed customer journals/);
 assert.deepEqual(calls[0].args,['shop-1',['sale-1','collection-1']]);
 assert.match(calls[0].sql,/shop_id=\$1 AND source_kind='Reversal' AND source_id=ANY\(\$2::text\[\]\)/);
});
test('unreversed journals remain admissible and empty lists require no query',async()=>{
 let calls=0;const c={query:async()=>{calls++;return {rowCount:0};}};
 await assertUnreversedSaleJournals(c,'shop-1',[]);
 assert.equal(calls,0);
 await assertUnreversedSaleJournals(c,'shop-1',['sale-1']);
 assert.equal(calls,1);
});
test('original sale, partial return and mixed refund review all check reversal evidence',()=>{
 assert.match(reconcile,/assertUnreversedSaleJournals\(c,shopId,\[journal.id\]\)/);
 assert.match(reconcile,/assertUnreversedSaleJournals\(c,shopId,\[\.\.\.payments,\.\.\.returns\]/);
 assert.ok(mixed.indexOf('await assertUnreversedSaleJournals(c,shopId,movements')>0);
 assert.ok(mixed.indexOf('await assertUnreversedSaleJournals(c,shopId,movements')<mixed.indexOf('if(input.previewOnly)return'));
});
