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
// One unpaid, undiscounted sale. Invoice prices are per selling unit. Stock
// movements use the factor saved at checkout, never a replacement factor.
// Check both directions with EXCEPT ALL so duplicate quantities, split rows,
// or different products with the same total cannot hide a missing deduction.
function buildCreditSql(observeEdits){
 return `WITH lines AS (
 SELECT i.*, i.quantity::numeric*coalesce(i.base_units_per_sale_unit,1) AS base_qty
 FROM sales_transaction_items i
), expected AS (
 SELECT t.id AS reference_id,t.shop_id,i.product_id,-i.base_qty AS quantity
 FROM lines i JOIN sales_transactions t ON t.id=i.transaction_id
), actual AS (
 SELECT reference_id,shop_id,product_id,quantity::numeric AS quantity
 FROM stock_logs WHERE type='Stock Out' AND reason='Invoice Sale Checkout'
), movements AS (
 SELECT shop_id,product_id,sum(quantity::numeric) AS balance
 FROM stock_logs GROUP BY shop_id,product_id
)
SELECT
 ${emptyTables.map(t=>'NOT EXISTS (SELECT 1 FROM '+t+')').join(' AND ')}
 AND (SELECT count(*) FROM sales_transactions)=1
 AND (SELECT count(*) FROM lines) BETWEEN 1 AND 1000
 AND (SELECT count(*) FROM ars_invoice_due_dates)=1
 AND (SELECT count(*) FROM ars_invoice_requests)=1
 AND NOT EXISTS (TABLE expected EXCEPT ALL TABLE actual)
 AND NOT EXISTS (TABLE actual EXCEPT ALL TABLE expected)
 AND NOT EXISTS (
  SELECT 1 FROM stock_logs l LEFT JOIN products p ON p.id=l.product_id AND p.shop_id=l.shop_id
  WHERE p.id IS NULL OR (
   (l.type='Stock Out' AND l.reason='Invoice Sale Checkout' AND l.quantity<0 AND l.reference_id IS NOT NULL)
   OR (l.type='Stock In' AND l.reason='Initial Product Registration Intake' AND l.quantity>0
       AND l.id='initial-stock-'||p.id AND l.reference_id IS NULL)${observeEdits?" OR l.type='Stock Adjust'":''}
  ) IS NOT TRUE
 )
 AND NOT EXISTS (
  SELECT 1 FROM products p LEFT JOIN movements m ON m.product_id=p.id AND m.shop_id=p.shop_id
  WHERE p.quantity IS DISTINCT FROM coalesce(m.balance,0) OR p.quantity<0
 )
 AND EXISTS (
 SELECT 1 FROM sales_transactions t
 JOIN customers c ON c.id=t.customer_id AND c.shop_id=t.shop_id
 JOIN ars_invoice_requests r ON r.id=t.id AND r.shop_id=t.shop_id
 JOIN ars_invoice_due_dates d ON d.invoice_id=t.id AND d.shop_id=t.shop_id
 WHERE trim(t.id)<>'' AND trim(t.shop_id)<>'' AND trim(t.invoice_number)<>''
 AND t.created_at IS NOT NULL AND t.status='Completed' AND t.refunded_at IS NULL
 AND t.payment_status='CREDIT SALE' AND t.payment_method='Credit Account'
 AND coalesce(t.cash_received,0)=0 AND coalesce(t.change_due,0)=0
 AND trim(r.fingerprint)<>'' AND isfinite(d.due_date::date)
 AND d.due_date::date >= (t.date AT TIME ZONE 'Asia/Colombo')::date
 AND t.total BETWEEN 0.01 AND 9999999999.99 AND c.credit_balance=t.total
 AND t.subtotal=(SELECT sum(i.selling_price::numeric*i.quantity) FROM lines i)
 AND t.tax>=0 AND t.discount_amount=0 AND t.total=t.subtotal+t.tax
 AND NOT EXISTS (
  SELECT 1 FROM lines i LEFT JOIN products p ON p.id=i.product_id AND p.shop_id=t.shop_id
  WHERE (i.transaction_id=t.id AND trim(p.id)<>'' AND i.quantity>0 AND i.selling_price>=0
    AND i.discount=0 AND i.discount_amount=0 AND i.variant_id IS NULL
    AND coalesce(p.variants_json,'[]'::jsonb)='[]'::jsonb AND i.base_qty BETWEEN 1 AND 2147483647
    AND (
      (p.shared_stock_units IS NULL AND i.selling_unit_id IS NULL
       AND i.selling_unit_label IS NULL AND i.base_units_per_sale_unit IS NULL)
      OR (trim(i.selling_unit_id)<>'' AND trim(i.selling_unit_label)<>'' AND i.base_units_per_sale_unit>0
       AND (SELECT count(*)=1 AND bool_and(u->'id'=to_jsonb(i.selling_unit_id)
         AND u->'label'=to_jsonb(i.selling_unit_label) AND u->'baseUnits'=to_jsonb(i.base_units_per_sale_unit))
        FROM jsonb_array_elements(p.shared_stock_units->'units') u
        WHERE u->>'id'=i.selling_unit_id))
    )
  ) IS NOT TRUE
 )
 AND NOT EXISTS (SELECT 1 FROM customers x WHERE x.shop_id IS DISTINCT FROM t.shop_id
   OR (x.id<>t.customer_id AND x.credit_balance IS DISTINCT FROM 0))
 AND NOT EXISTS (SELECT 1 FROM products x WHERE x.shop_id IS DISTINCT FROM t.shop_id OR (x.quantity>=0) IS NOT TRUE)
 AND NOT EXISTS (SELECT 1 FROM ars_financial_accounts x WHERE x.shop_id IS DISTINCT FROM t.shop_id)
 ) AS matched`;
}
export const creditSql=buildCreditSql(false);

// A separate observation, never an approval profile. An edited opening
// quantity needs the original creation record, one update and one movement.
// Dates are the PostgreSQL transaction times, not the clocks in the JS IDs.
const editChecks={
 snapshot:["Read-only snapshot", "current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read'"],
 sale:["Invoice, stock and other records", "(SELECT matched FROM sale_check)"],
 types:["Only intake, checkout and product edits", "NOT EXISTS (SELECT FROM stock_logs WHERE type NOT IN ('Stock In','Stock Out','Stock Adjust') OR type IS NULL)"],
 found:["Positive product edit present", "EXISTS (SELECT FROM edits)"],
 unique_edit:["One edit per affected product", "NOT EXISTS (SELECT product_id FROM edits GROUP BY product_id HAVING count(*)<>1)"],
 no_intake:["No opening intake for edited products", "NOT EXISTS (SELECT FROM edits e JOIN stock_logs l ON l.product_id=e.product_id WHERE l.type='Stock In')"],
 reason:["Product editor reason", "EVERY_EDIT e.reason IN ('Modified catalog specifications','Manual Product Adjustment')"],
 movement:["Positive quantity without refund or reference", "EVERY_EDIT e.quantity>0 AND e.reference_id IS NULL AND e.refund_data IS NULL"],
 item:["Same product and shop without variants", "EVERY_EDIT e.product_name=e.current_name AND trim(e.current_name)<>'' AND coalesce(e.variants_json,'[]'::jsonb)='[]'::jsonb"],
 identity:["Product edit identifier", "EVERY_EDIT starts_with(e.id,'adjust-'||e.product_id||'-') AND substring(e.id FROM length(e.product_id)+9) ~ '^[0-9]{13}$'"],
 created:["Product creation record", "EVERY_EDIT e.created_ok"],
 zero_open:["Zero opening quantity evidence", "EVERY_EDIT e.zero_ok"],
 timing:["Creation before edit", "EVERY_EDIT isfinite(e.date) AND e.created_at=e.date AND e.product_created<e.date"],
 sequence:["Stock available before each checkout", `NOT EXISTS (
   SELECT FROM stock_logs s WHERE s.type='Stock Out' AND NOT EXISTS (
    SELECT FROM stock_logs o WHERE o.shop_id=s.shop_id AND o.product_id=s.product_id
    AND o.type IN ('Stock Adjust','Stock In') AND o.date<s.date AND isfinite(o.date) AND isfinite(s.date)
   ))`],
 pair:["One matching update at the same time", "EVERY_EDIT e.audit_count=1"],
 actor:["Product editor and role", "EVERY_EDIT e.actor_ok"],
 details:["Shop, product and exact quantity in update", "EVERY_EDIT e.details_ok"],
 extra:["No unpaired stock-changing product updates", `NOT EXISTS (
    SELECT FROM activity_logs a WHERE a.action='Updated Product'
    AND NOT (right(a.details,length('; stock changed by 0.'))='; stock changed by 0.')
    AND (SELECT count(*) FROM edits e WHERE e.audit_id=a.id)<>1)`]
};
const editPredicates=Object.entries(editChecks).map(([key,[,expr]])=>{
 const test=expr.startsWith('EVERY_EDIT ')?'NOT EXISTS (SELECT FROM edits e WHERE ('+expr.slice(11)+') IS NOT TRUE)':expr;
 return '('+test+') IS TRUE AS '+key;
});
export const editCreditSql=`WITH sale_check AS (${buildCreditSql(true)}),
locations AS (
 SELECT s.store_name,s.shop_profiles FROM store_settings s WHERE s.id='default'
), edits AS (
 -- Some installed schemas predate the optional refund snapshot column.
 SELECT l.*,nullif(to_jsonb(l)->'refund_costing_snapshot','null'::jsonb) AS refund_data,
    p.created_at AS product_created,p.name AS current_name,p.variants_json,
    (c.action='Added Product' AND c.date=p.created_at AND c.created_at=c.date
      AND starts_with(c.details,'Added '||p.name||' (SKU: '||p.sku||') to '||shop.title||'.')) AS created_ok,
    (CASE WHEN p.shared_stock_units IS NOT NULL THEN
       (right(c.details,length('; opening base quantity 0.'))='; opening base quantity 0.') AND strpos(c.details,' Shared stock: {')>0
     ELSE c.details='Added '||p.name||' (SKU: '||p.sku||') to '||shop.title||'.' END) AS zero_ok,
    a.*
 FROM stock_logs l LEFT JOIN products p ON p.id=l.product_id AND p.shop_id=l.shop_id
 LEFT JOIN activity_logs c ON c.id='product-created-'||p.id AND c.shop_id=l.shop_id
 LEFT JOIN LATERAL (
   SELECT coalesce(nullif((SELECT x->>'name' FROM jsonb_array_elements(s.shop_profiles) x WHERE x->>'id'=l.shop_id),''),s.store_name) AS title FROM locations s
 ) shop ON true
 CROSS JOIN LATERAL (
   SELECT count(*) AS audit_count,min(u.id) AS audit_id,
    bool_and(u.user_name=l.user_name AND trim(l.user_name)<>'' AND u.role IN ('Super Admin','Store Manager','Inventory Staff')) AS actor_ok,
    bool_and(u.details='Updated '||l.product_name||' in '||shop.title||'; stock changed by '||l.quantity::text||'.') AS details_ok
   FROM activity_logs u
   WHERE u.action='Updated Product' AND u.shop_id=l.shop_id AND u.date=l.date AND u.created_at=u.date
    AND starts_with(u.id,'edit-'||l.product_id||'-') AND substring(u.id FROM length(l.product_id)+7) ~ '^[0-9]{13}$'
 ) a
 WHERE l.type='Stock Adjust'
)
SELECT ${editPredicates.join(',\n')}`;

// Keep the check independent of existing evidence / authorization schemas.
export function describeCreditEdit(rows){
 const keys=Object.keys(editChecks);
 if(rows.length!==1||Object.keys(rows[0]).length!==keys.length||keys.some(k=>typeof rows[0][k]!=='boolean'))throw Error('Missing observation');
 const reasons=keys.filter(k=>!rows[0][k]).map(k=>editChecks[k][0]);
 return {matched:reasons.length===0,reasons,startupAllowed:false,recoveryAllowed:false,accountingVerified:false};
}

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
