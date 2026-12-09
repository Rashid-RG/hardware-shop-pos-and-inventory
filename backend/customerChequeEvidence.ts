import type {PoolClient} from 'pg';

/** SQL predicate for an existing cleared cheque (alias q). Historical receipts
 * before accounting cutover still require the payment, bank movement and event.
 * A recorded journal, if present, must never be reversed or mismatched. */
export const clearedCustomerChequeEvidence = `q.status='Cleared' AND q.payment_id='cpay-cheque-'||q.id
 AND NOT(q.invoice_id IS NOT NULL AND q.historical_bill_id IS NOT NULL)
 AND EXISTS(SELECT 1 FROM customer_credit_payments p
 WHERE p.shop_id=q.shop_id AND p.id=q.payment_id AND p.customer_id=q.customer_id
 AND p.invoice_id IS NOT DISTINCT FROM q.invoice_id AND p.payment_method='Cheque'
 AND p.amount=q.amount AND p.receipt_snapshot IS NOT NULL AND p.date>=q.received_date AND p.date>=q.due_date
 AND (SELECT COUNT(*) FROM ars_customer_cheque_events e WHERE e.shop_id=q.shop_id AND e.cheque_id=q.id)=3
 AND EXISTS(SELECT 1 FROM ars_customer_cheque_events e WHERE e.shop_id=q.shop_id AND e.cheque_id=q.id AND e.previous_status IS NULL AND e.next_status='Received' AND e.effective_date=q.received_date)
 AND EXISTS(SELECT 1 FROM ars_customer_cheque_events e WHERE e.shop_id=q.shop_id AND e.cheque_id=q.id AND e.previous_status='Received' AND e.next_status='Deposited' AND e.effective_date>=q.received_date AND e.effective_date>=q.due_date AND e.effective_date<=p.date)
 AND (SELECT COUNT(*) FROM ars_customer_cheque_events e WHERE e.shop_id=q.shop_id AND e.cheque_id=q.id AND e.next_status='Cleared')=1
 AND EXISTS(SELECT 1 FROM ars_customer_cheque_events e WHERE e.shop_id=q.shop_id AND e.cheque_id=q.id AND e.previous_status='Deposited' AND e.next_status='Cleared' AND e.effective_date=p.date)
 AND (SELECT COUNT(*) FROM ars_financial_movements m WHERE m.shop_id=q.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection')=1
 AND EXISTS(SELECT 1 FROM ars_financial_movements m JOIN ars_financial_accounts a ON a.shop_id=m.shop_id AND a.id=m.account_id
 WHERE m.shop_id=q.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection'
 AND m.account_id=q.deposit_account_id AND a.kind='Bank' AND m.amount=p.amount AND m.effective_date=p.date)
 AND (SELECT COUNT(*) FROM ars_historical_receivable_payments h WHERE h.shop_id=q.shop_id AND h.payment_id=p.id)=CASE WHEN q.historical_bill_id IS NULL THEN 0 ELSE 1 END
 AND (q.historical_bill_id IS NULL OR EXISTS(SELECT 1 FROM ars_historical_receivable_payments h JOIN ars_historical_receivable_activations b ON b.shop_id=h.shop_id AND b.id=h.bill_id
 WHERE h.shop_id=q.shop_id AND h.payment_id=p.id AND h.bill_id=q.historical_bill_id AND b.customer_id=q.customer_id))
 AND (NOT EXISTS(SELECT 1 FROM ars_gl_cutover k WHERE k.shop_id=q.shop_id AND k.posting_enabled AND p.date>=k.cutover_date)
 OR EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=q.shop_id AND j.source_kind='CustomerCollection' AND j.source_id=p.id))
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=q.shop_id AND j.source_kind='CustomerCollection' AND j.source_id=p.id AND (
 j.posting_date<>p.date OR EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id AND NOT(
 v.id='refund-collection:'||p.id AND EXISTS(SELECT 1 FROM sales_transactions t WHERE t.shop_id=q.shop_id AND t.id=q.invoice_id AND t.customer_id=q.customer_id AND t.status='Refunded')
 AND (SELECT COUNT(*) FROM ars_financial_movements f WHERE f.shop_id=q.shop_id AND f.source_id=p.id AND f.movement_kind='Invoice Refund')=1
 AND EXISTS(SELECT 1 FROM ars_financial_movements f WHERE f.shop_id=q.shop_id AND f.source_id=p.id AND f.movement_kind='Invoice Refund' AND f.account_id=q.deposit_account_id AND f.amount=-p.amount AND f.effective_date=v.posting_date AND f.effective_date>=p.date)))
 OR (SELECT COALESCE(SUM(l.debit),0) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)<>p.amount
 OR (SELECT COALESCE(SUM(l.credit),0) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)<>p.amount
 OR (SELECT COUNT(*) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)<>2
 OR NOT EXISTS(SELECT 1 FROM ars_gl_lines l JOIN ars_gl_account_mappings m ON m.shop_id=l.shop_id AND m.account_code=l.account_code
 JOIN ars_gl_accounts a ON a.shop_id=l.shop_id AND a.code=l.account_code
 WHERE l.shop_id=j.shop_id AND l.journal_id=j.id AND m.mapping_kind='financialAccount' AND m.source_id=q.deposit_account_id AND a.kind='Asset' AND l.debit=p.amount AND l.credit=0)
 OR NOT EXISTS(SELECT 1 FROM ars_gl_lines l JOIN ars_gl_account_mappings m ON m.shop_id=l.shop_id AND m.account_code=l.account_code
 JOIN ars_gl_accounts a ON a.shop_id=l.shop_id AND a.code=l.account_code
 WHERE l.shop_id=j.shop_id AND l.journal_id=j.id AND m.mapping_kind='receivables' AND m.source_id='control' AND a.kind='Asset' AND l.credit=p.amount AND l.debit=0))))`;

export async function assertClearedCustomerChequeEvidence(c:PoolClient,shopId:string,chequeId:string){
 const row=(await c.query(`SELECT (${clearedCustomerChequeEvidence}) AS verified FROM ars_customer_cheques q WHERE q.shop_id=$1 AND q.id=$2`,[shopId,chequeId])).rows[0];
 if(row?.verified!==true)throw Error('Cleared cheque payment evidence requires reconciliation.');
}
