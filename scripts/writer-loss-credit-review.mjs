import {setupProfile} from './writer-loss-setup-review.mjs';
// Bounded evidence for an unposted, single credit sale. This is never idle
// evidence, a restore receipt, independent attestation or authority to start.
const profile=Object.freeze({
 business:'selected-checks-match', financial:'credit-review', stockPayables:'estimate-review',
 partnerPayroll:'selected-checks-match', partner:'inactive-verified', imports:'inactive-verified',
 payroll:'inactive-verified', inventory:'stock-link-review'
});
export function creditProfile(s){
 return !!s && Object.keys(s).length===8 && Object.keys(profile).every(k=>s[k]===profile[k]);
}
export function reviewSectionMatches(saved,fresh,k){
 if(setupProfile(saved)||setupProfile(fresh))return setupProfile(saved)&&setupProfile(fresh)&&Object.hasOwn(profile,k);
 return (creditProfile(saved)&&creditProfile(fresh)&&Object.hasOwn(profile,k)) ||
  (['selected-checks-match','estimate-review'].includes(saved?.[k])&&saved[k]===fresh?.[k]);
}

const emptyTables=[
 'ars_gl_cutover','ars_gl_account_mappings','ars_gl_journals','ars_gl_lines',
 'ars_business_partners','ars_partner_capital_entries','ars_gl_import_obligations',
 'ars_gl_import_receipt_allocations','ars_gl_import_settlements','ars_gl_import_obligation_reviews',
 'ars_gl_payroll_accruals','ars_gl_employee_advance_disbursements','ars_gl_employee_advance_recoveries',
 'ars_gl_salary_payments','ars_gl_statutory_settlements','ars_financial_movements',
 'ars_customer_cheques','ars_customer_cheque_events','ars_supplier_cheques','ars_supplier_cheque_events',
 'ars_historical_receivable_activations','ars_historical_receivable_payments',
 'ars_historical_payable_activations','ars_historical_payable_payments',
 'customer_credit_payments','ars_gl_sales_returns','purchase_orders','purchase_order_items','supplier_payments'
];
// Table names are compile-time constants. Any absent relation fails the probe.
export const creditSql=`SELECT
 ${emptyTables.map(t=>'NOT EXISTS (SELECT 1 FROM '+t+')').join(' AND ')}
 AND (SELECT count(*) FROM sales_transactions)=1
 AND (SELECT count(*) FROM sales_transaction_items)=1
 AND (SELECT count(*) FROM ars_invoice_due_dates)=1
 AND (SELECT count(*) FROM ars_invoice_requests)=1
 AND (SELECT count(*) FROM stock_logs WHERE type='Stock Out' OR reason='Invoice Sale Checkout')=1
 AND EXISTS (
 SELECT 1 FROM sales_transactions t
 JOIN customers c ON c.id=t.customer_id AND c.shop_id=t.shop_id
 JOIN ars_invoice_requests r ON r.id=t.id AND r.shop_id=t.shop_id
 JOIN ars_invoice_due_dates d ON d.invoice_id=t.id AND d.shop_id=t.shop_id
 JOIN sales_transaction_items i ON i.transaction_id=t.id
 JOIN products p ON p.id=i.product_id AND p.shop_id=t.shop_id
 JOIN stock_logs l ON l.reference_id=t.id AND l.shop_id=t.shop_id AND l.product_id=i.product_id
 WHERE trim(t.id)<>'' AND trim(t.shop_id)<>'' AND trim(t.invoice_number)<>''
 AND t.created_at IS NOT NULL AND t.status='Completed' AND t.refunded_at IS NULL
 AND t.payment_status='CREDIT SALE' AND t.payment_method='Credit Account'
 AND coalesce(t.cash_received,0)=0 AND coalesce(t.change_due,0)=0
 AND trim(r.fingerprint)<>'' AND isfinite(d.due_date::date)
 AND d.due_date::date >= (t.date AT TIME ZONE 'Asia/Colombo')::date
 AND t.total BETWEEN 0.01 AND 9999999999.99 AND c.credit_balance=t.total
 AND i.quantity>0 AND i.variant_id IS NULL AND i.selling_unit_id IS NULL AND i.base_units_per_sale_unit IS NULL AND i.discount=0 AND i.discount_amount=0
 AND i.selling_price*i.quantity=t.subtotal AND t.tax>=0 AND t.discount_amount=0
 AND t.total=t.subtotal+t.tax AND l.quantity=-i.quantity
 AND l.type='Stock Out' AND l.reason='Invoice Sale Checkout'
 AND (SELECT count(*) FROM stock_logs WHERE reference_id=t.id)=1
 AND NOT EXISTS (SELECT 1 FROM customers x WHERE x.shop_id IS DISTINCT FROM t.shop_id
   OR (x.id<>t.customer_id AND x.credit_balance IS DISTINCT FROM 0))
 AND NOT EXISTS (SELECT 1 FROM products x WHERE x.shop_id IS DISTINCT FROM t.shop_id OR (x.quantity>=0) IS NOT TRUE)
 AND NOT EXISTS (SELECT 1 FROM ars_financial_accounts x WHERE x.shop_id IS DISTINCT FROM t.shop_id)
 ) AS matched`;

export async function reviewCredit(client,s,f,v){
 if(s.business!==profile.business||s.stockPayables!==profile.stockPayables||
    s.partnerPayroll!==profile.partnerPayroll||s.financial!=='review-required'||s.inventory!=='review-required'||
    !['partner','imports','payroll'].every(k=>s[k]==='no-coverage')||
    f?.state!=='control-review-required'||!Number.isSafeInteger(f.compared)||f.compared<2||
    f.counts?.['posting-disabled']!==f.compared||
    !['matched','mismatch','unmapped','mapping-review'].every(k=>f.counts[k]===0)||
    v?.state!=='inventory-review-required'||!Number.isSafeInteger(v.productsInspected)||v.productsInspected<1||
    v.invalidProducts!==0||v.shopsWithDifferences!==0||v.shopsWithoutValidMapping!==1||
    v.shopsWithMatchingEstimate!==0)return false;
 await client.query('SAVEPOINT credit_review');
 try{
  const {rows}=await client.query(creditSql);
  return rows.length===1&&rows[0].matched===true?{...profile}:false;
 }catch{
  await client.query('ROLLBACK TO SAVEPOINT credit_review');
  return false;
 }finally{await client.query('RELEASE SAVEPOINT credit_review');}
}
