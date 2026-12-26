// Review of starting stock and zero customer balances only. This cannot prove
// an interrupted operation settled, verify valuations or authorize a restart.
const profile=Object.freeze({
 business:'selected-checks-match',financial:'zero-balance-review',stockPayables:'estimate-review',
 partnerPayroll:'selected-checks-match',partner:'inactive-verified',imports:'inactive-verified',
 payroll:'inactive-verified',inventory:'initial-stock-review'
});
export function setupProfile(s){
 return !!s&&Object.keys(s).length===8&&Object.keys(profile).every(k=>Object.hasOwn(s,k)&&s[k]===profile[k]);
}

// Only fixed relation names. Missing or unreadable relations must fail closed.
const emptyTables=[
 'ars_business_partners','ars_cash_handovers','ars_collection_assignment_events',
 'ars_collection_assignments','ars_customer_cheque_events','ars_customer_cheques',
 'ars_customer_settlement_email_evidence','ars_editable_invoice_drafts','ars_fifo_collections',
 'ars_financial_movements','ars_financial_reconciliations','ars_gl_customer_advance_allocations',
 'ars_gl_customer_advances','ars_gl_documentary_reviews','ars_gl_employee_advance_disbursements',
 'ars_gl_employee_advance_recoveries','ars_gl_employee_advance_requests','ars_gl_employee_advance_reviews',
 'ars_gl_import_charge_recoveries','ars_gl_import_obligation_reviews','ars_gl_import_obligations',
 'ars_gl_import_receipt_allocations','ars_gl_import_return_costs','ars_gl_import_settlements',
 'ars_gl_journals','ars_gl_lines','ars_gl_opening_proposals',
 'ars_gl_opening_reviews','ars_gl_partner_capital_reviews','ars_gl_payroll_accruals',
 'ars_gl_payroll_details','ars_gl_payroll_eligibility','ars_gl_payroll_eligibility_reviews',
 'ars_gl_payroll_policies','ars_gl_payroll_policy_reviews','ars_gl_payroll_proposals',
 'ars_gl_payroll_reviews','ars_gl_payroll_statutory_snapshots','ars_gl_period_closures',
 'ars_gl_purchase_return_lines','ars_gl_purchase_returns','ars_gl_salary_payments',
 'ars_gl_sales_return_lines','ars_gl_sales_return_refunds','ars_gl_sales_returns',
 'ars_gl_statutory_settlements','ars_gl_supplier_refunds','ars_historical_payable_activations',
 'ars_historical_payable_drafts','ars_historical_payable_payments','ars_historical_payable_reviews',
 'ars_historical_receivable_activations','ars_historical_receivable_drafts','ars_historical_receivable_payments',
 'ars_historical_receivable_reviews','ars_import_expense_links','ars_import_shipments',
 'ars_invoice_cost_corrections','ars_invoice_counter','ars_invoice_due_dates',
 'ars_invoice_requests','ars_landed_cost_approvals','ars_legacy_sale_return_units',
 'ars_packaging_drafts','ars_partner_capital_entries','ars_partner_ownership_agreements',
 'ars_partner_ownership_audit','ars_partner_profit_allocations','ars_partner_profit_shares',
 'ars_position_register','ars_receipt_batch_items','ars_receipt_batches',
 'ars_receipt_cost_entries','ars_supplier_cheque_events','ars_supplier_cheques',
 'ars_supplier_due_dates','cash_shifts','customer_credit_payments',
 'invoice_print_logs','manual_expenses','purchase_order_items',
 'purchase_orders','quotations','sales_transaction_items',
 'sales_transactions','supplier_payments',
];
const sql=`WITH shops AS (
 SELECT shop_id FROM public.customers UNION ALL SELECT shop_id FROM public.products
 UNION ALL SELECT shop_id FROM public.suppliers UNION ALL SELECT shop_id FROM public.ars_financial_accounts
 UNION ALL SELECT shop_id FROM public.ars_gl_cutover UNION ALL SELECT shop_id FROM public.ars_gl_accounts
 UNION ALL SELECT shop_id FROM public.ars_gl_account_mappings
)
SELECT current_setting('transaction_read_only')='on'
 AND current_setting('transaction_isolation')='repeatable read'
 AND (SELECT count(DISTINCT shop_id)=1 AND count(*) FILTER(WHERE nullif(trim(shop_id),'') IS NULL)=0 FROM shops)
 AND EXISTS(SELECT FROM public.customers)
 AND NOT EXISTS(SELECT FROM public.customers WHERE credit_balance IS DISTINCT FROM 0
   OR loyalty_balance IS DISTINCT FROM 0 OR purchase_count IS DISTINCT FROM 0)
 AND NOT EXISTS(SELECT FROM public.ars_gl_cutover WHERE posting_enabled IS DISTINCT FROM false)
 AND NOT EXISTS(SELECT FROM public.ars_gl_account_mappings WHERE mapping_kind='inventory')
 AND (SELECT count(*) FROM public.products)=$1
 AND EXISTS(SELECT FROM public.products WHERE quantity>0)
 AND NOT EXISTS(SELECT FROM public.products p WHERE
   (p.quantity>=0 AND p.cost_price>=0 AND (p.quantity=0 OR p.cost_price>0)) IS NOT TRUE
   OR p.shared_stock_units IS NOT NULL OR coalesce(p.variants_json,'[]'::jsonb)<>'[]'::jsonb
   OR (p.quantity>0 AND NOT EXISTS(SELECT FROM public.stock_logs l
      WHERE l.id='initial-stock-'||p.id AND l.product_id=p.id AND l.shop_id=p.shop_id)))
 AND NOT EXISTS(SELECT FROM public.stock_logs l LEFT JOIN public.products p
   ON p.id=l.product_id AND p.shop_id=l.shop_id
   WHERE p.id IS NULL OR l.id IS DISTINCT FROM 'initial-stock-'||p.id
   OR l.type IS DISTINCT FROM 'Stock In' OR l.reason IS DISTINCT FROM 'Initial Product Registration Intake'
   OR l.reference_id IS NOT NULL OR (l.quantity>0 AND l.quantity=p.quantity) IS NOT TRUE)
 AND (SELECT count(*) FROM public.stock_logs)=(SELECT count(*) FROM public.products WHERE quantity>0)
 AND ${emptyTables.map(name=>'NOT EXISTS(SELECT FROM public.'+name+')').join('\n AND ')} AS matched`;

export async function reviewSetup(client,s,f,v,stock){
 if(!s||Object.keys(s).length!==8||s.business!==profile.business||s.stockPayables!==profile.stockPayables||
    s.partnerPayroll!==profile.partnerPayroll||s.financial!=='review-required'||s.inventory!=='review-required'||
    !['partner','imports','payroll'].every(k=>s[k]==='no-coverage')||
    f?.state!=='control-review-required'||!Number.isSafeInteger(f.compared)||f.compared<2||
    f.counts?.['posting-disabled']!==f.compared||
    !['matched','mismatch','unmapped','mapping-review'].every(k=>f.counts[k]===0)||
    stock?.compared!==2||stock.counts?.['posting-disabled']!==2||
    v?.state!=='inventory-review-required'||!Number.isSafeInteger(v.productsInspected)||v.productsInspected<1||
    v.invalidProducts!==0||v.shopsWithDifferences!==0||v.shopsWithoutValidMapping!==1||
    v.shopsWithMatchingEstimate!==0)return false;
 await client.query('SAVEPOINT setup_review');
 try{
  const {rows}=await client.query(sql,[v.productsInspected]);
  return rows.length===1&&rows[0].matched===true?{...profile}:false;
 }catch{
  await client.query('ROLLBACK TO SAVEPOINT setup_review');
  return false;
 }finally{await client.query('RELEASE SAVEPOINT setup_review');}
}
