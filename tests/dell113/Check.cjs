// Diagnostic only. No restore, writes, approvals or startup.
'use strict';
const {inspect,need,failure,setStep}=require('./Verify113.cjs');
const path=require('node:path'),fs=require('node:fs');
const groups={
 partners:/partner/,
 imports:/import|landed_cost/,
 payroll:/payroll|employee_advance|salary_payment|statutory_settlement/,
 purchases:/purchase_|supplier_|receipt_batch|receipt_cost/,
 money:/financial_movements|financial_reconciliations|cash_|expenses|cheque|customer_advance|fifo_collection|customer_credit_payment|customer_settlement/,
 prior:/historical_/,
 ledger:/gl_(lines|journals|opening|period_closures|documentary)/,
 billing:/sales_|invoice_(requests|due_dates|drafts|cost_corrections|print_logs)/
};
const schema='activity_logs app_state ars_business_email_outbox ars_business_email_owner ars_business_email_verification ars_business_partners ars_cash_handovers ars_collection_assignment_events ars_collection_assignments ars_customer_cheque_events ars_customer_cheques ars_customer_email_attempts ars_customer_email_outbox ars_customer_email_preference_events ars_customer_email_preferences ars_customer_email_preflight ars_customer_email_reminders ars_customer_email_statements ars_customer_email_verification ars_customer_settlement_email_evidence ars_editable_invoice_drafts ars_fifo_collections ars_financial_accounts ars_financial_movements ars_financial_reconciliations ars_gl_account_audit ars_gl_account_mappings ars_gl_accounts ars_gl_customer_advance_allocations ars_gl_customer_advances ars_gl_cutover ars_gl_documentary_reviews ars_gl_employee_advance_disbursements ars_gl_employee_advance_recoveries ars_gl_employee_advance_requests ars_gl_employee_advance_reviews ars_gl_import_charge_recoveries ars_gl_import_obligation_reviews ars_gl_import_obligations ars_gl_import_receipt_allocations ars_gl_import_return_costs ars_gl_import_settlements ars_gl_journals ars_gl_lines ars_gl_opening_proposals ars_gl_opening_reviews ars_gl_partner_capital_reviews ars_gl_payroll_accruals ars_gl_payroll_details ars_gl_payroll_eligibility ars_gl_payroll_eligibility_reviews ars_gl_payroll_policies ars_gl_payroll_policy_reviews ars_gl_payroll_proposals ars_gl_payroll_reviews ars_gl_payroll_statutory_snapshots ars_gl_period_closures ars_gl_purchase_return_lines ars_gl_purchase_returns ars_gl_salary_payments ars_gl_sales_return_lines ars_gl_sales_return_refunds ars_gl_sales_returns ars_gl_statutory_settlements ars_gl_supplier_refunds ars_historical_payable_activations ars_historical_payable_drafts ars_historical_payable_payments ars_historical_payable_reviews ars_historical_receivable_activations ars_historical_receivable_drafts ars_historical_receivable_payments ars_historical_receivable_reviews ars_import_expense_links ars_import_shipments ars_installed_cloud_schedule ars_invoice_cost_corrections ars_invoice_counter ars_invoice_due_dates ars_invoice_requests ars_landed_cost_approvals ars_legacy_sale_return_units ars_outstanding_report_schedule ars_outstanding_report_snapshots ars_overdue_credit_policy ars_overdue_credit_policy_history ars_packaging_drafts ars_partner_capital_entries ars_partner_ownership_agreements ars_partner_ownership_audit ars_partner_profit_allocations ars_partner_profit_shares ars_position_register ars_receipt_batch_items ars_receipt_batches ars_receipt_cost_entries ars_representative_accounts ars_representative_logins ars_supplier_cheque_events ars_supplier_cheques ars_supplier_due_dates ars_whatsapp_consent ars_whatsapp_consent_events ars_whatsapp_reminders auth_sessions cash_shifts customer_credit_payments customers employees invoice_print_logs manual_expenses offline_owner_recovery password_recovery password_recovery_audit products purchase_order_items purchase_orders quotations sales_transaction_items sales_transactions stock_logs store_settings supplier_payments suppliers users'.split(' ');
function activity(t){
 const flags={};
 need(schema.length===125&&Object.keys(t).length===schema.length&&schema.every(n=>Number.isSafeInteger(t[n]?.rows)&&t[n].rows>=0),'Incomplete table coverage');
 for(const [k,re] of Object.entries(groups)){
  const relevant=schema.filter(n=>re.test(n));
  need(relevant.length>0,'Unknown control group');
  flags[k]=relevant.some(n=>t[n].rows>0);
 }
 return flags;
}
const query=`
SELECT
 current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read' AS protected_snapshot,
 (SELECT count(*)::int FROM public.customers) AS customers,
 (SELECT count(*)::int FROM public.products) AS products,
 (SELECT count(*)::int FROM public.stock_logs) AS logs,
 EXISTS(SELECT 1 FROM public.customers WHERE credit_balance IS DISTINCT FROM 0) AS balances,
 EXISTS(SELECT 1 FROM public.customers WHERE purchase_count IS DISTINCT FROM 0 OR loyalty_balance IS DISTINCT FROM 0) AS customer_history,
 EXISTS(SELECT 1 FROM public.ars_gl_cutover WHERE posting_enabled IS TRUE) AS posting,
 EXISTS(SELECT 1 FROM public.ars_gl_account_mappings WHERE mapping_kind='inventory' AND source_id='control') AS inventory_link,
 EXISTS(SELECT 1 FROM public.products WHERE quantity>0) AS stock,
 EXISTS(SELECT 1 FROM public.products WHERE quantity IS NULL OR quantity<0 OR cost_price IS NULL OR cost_price<0 OR (quantity>0 AND cost_price=0)) AS invalid_base,
 EXISTS(SELECT 1 FROM public.products WHERE shared_stock_units IS NOT NULL OR coalesce(variants_json,'[]'::jsonb)<>'[]'::jsonb) AS complex_units,
 EXISTS(SELECT 1 FROM public.stock_logs l LEFT JOIN public.products p ON p.id=l.product_id AND p.shop_id=l.shop_id
 WHERE p.id IS NULL OR l.type IS DISTINCT FROM 'Stock In' OR l.reason IS DISTINCT FROM 'Initial Product Registration Intake'
 OR l.id IS DISTINCT FROM ('initial-stock-'||p.id) OR (l.quantity>0) IS NOT TRUE OR l.reference_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM public.products p WHERE p.quantity IS DISTINCT FROM
  (SELECT coalesce(sum(l.quantity),0) FROM public.stock_logs l WHERE l.product_id=p.id AND l.shop_id=p.shop_id)) AS stock_review,
 (SELECT count(DISTINCT shop_id)<>1 OR count(*) FILTER(WHERE nullif(trim(shop_id),'') IS NULL)>0
  FROM (SELECT shop_id FROM public.customers UNION ALL SELECT shop_id FROM public.products
   UNION ALL SELECT shop_id FROM public.ars_financial_accounts UNION ALL SELECT shop_id FROM public.suppliers
   UNION ALL SELECT shop_id FROM public.ars_gl_cutover UNION ALL SELECT shop_id FROM public.ars_gl_account_mappings) shops) AS scope_review
`;
async function snapshot(db,t){
 const flags=activity(t);
 const result=await db.query(query);
 const row=result.rows[0];
 need(result.rows.length===1&&row?.protected_snapshot===true,'Snapshot unavailable');
 for(const [field,table] of Object.entries({customers:'customers',products:'products',logs:'stock_logs'})){
  need(Number.isSafeInteger(row[field])&&row[field]>=0&&row[field]===t[table]?.rows,'Snapshot count mismatch');
 }
 for(const field of ['balances','customer_history','posting','inventory_link','stock','invalid_base','complex_units','stock_review','scope_review']){
  need(typeof row[field]==='boolean','Unknown control result');flags[field]=row[field];
 }
 return {flags,customers:row.customers,products:row.products,logs:row.logs};
}
function summarize({flags:f,customers,products,logs}){
 const used=Object.keys(groups).filter(k=>f[k]);
 const issues=['balances','customer_history','invalid_base','complex_units','stock_review','scope_review'].filter(k=>f[k]);
 return [
 'Customers '+customers+' | products '+products+' | stock entries '+logs,
 'Recorded activity in checked areas: '+(used.join(', ')||'none'),
 'Customer balances: '+(f.balances?'check needed':'all zero'),
 'Stock: '+(f.stock_review||f.invalid_base||f.complex_units?'needs review':f.stock?'matches initial entries only':'no units recorded'),
 'Posting enabled: '+(f.posting?'yes':'no')+' | inventory link present: '+(f.inventory_link?'yes':'no'),
 'Other flags: '+(issues.join(', ')||'none'),
 'Billing paused. No approval or changes made.'
 ];
}
async function main(){
 need(process.argv.length===2,'Use the supplied launcher');
 console.log('Dell TEST. Keep ERP closed and Docker running. Checking saved records only.');
 let facts;
 const {backup,recheck,state}=await inspect(async(db,t)=>{
  setStep('read-only accounts and stock check');
  facts=await snapshot(db,t);
 });
 need(backup.diagnostic&&facts?.customers===3,'Incident or original customer count differs');
 await recheck();
 const root=path.join(state,'runtime');
 const present=p=>{try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
 const file=present(path.join(root,'.ars-writer-loss-review.json'));
 const folder=present(path.join(root,'writer-loss-evidence',backup.id));
 const receipt=folder&&present(path.join(root,'writer-loss-evidence',backup.id,'isolated-restore-receipt.json'));
 console.log('\nDELL REVIEW');
 console.log('Review record / incident folder / formal receipt:',...[file,folder,receipt].map(x=>x?'present':'absent'));
 console.log(summarize(facts).join('\n'));
}
if(require.main===module)main().catch(failure);
module.exports={schema,groups,activity,snapshot,summarize};
