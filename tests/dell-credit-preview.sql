-- Read-only Dell TEST snapshot. No clearance, evidence writes or live restore.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SELECT current_database()='hardware_pos_ars' AND system_identifier::text=:'cluster'
 AND (SELECT oid::text FROM pg_database WHERE datname=current_database())=:'oid'
 AS identity_ok FROM pg_control_system() \gset
\if :identity_ok
WITH lines AS (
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
 NOT EXISTS (SELECT 1 FROM ars_gl_cutover) AND NOT EXISTS (SELECT 1 FROM ars_gl_account_mappings) AND NOT EXISTS (SELECT 1 FROM ars_gl_journals) AND NOT EXISTS (SELECT 1 FROM ars_gl_lines) AND NOT EXISTS (SELECT 1 FROM ars_business_partners) AND NOT EXISTS (SELECT 1 FROM ars_partner_capital_entries) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_obligations) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_receipt_allocations) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_settlements) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_obligation_reviews) AND NOT EXISTS (SELECT 1 FROM ars_gl_payroll_accruals) AND NOT EXISTS (SELECT 1 FROM ars_gl_employee_advance_disbursements) AND NOT EXISTS (SELECT 1 FROM ars_gl_employee_advance_recoveries) AND NOT EXISTS (SELECT 1 FROM ars_gl_salary_payments) AND NOT EXISTS (SELECT 1 FROM ars_gl_statutory_settlements) AND NOT EXISTS (SELECT 1 FROM ars_financial_movements) AND NOT EXISTS (SELECT 1 FROM ars_customer_cheques) AND NOT EXISTS (SELECT 1 FROM ars_customer_cheque_events) AND NOT EXISTS (SELECT 1 FROM ars_supplier_cheques) AND NOT EXISTS (SELECT 1 FROM ars_supplier_cheque_events) AND NOT EXISTS (SELECT 1 FROM ars_historical_receivable_activations) AND NOT EXISTS (SELECT 1 FROM ars_historical_receivable_payments) AND NOT EXISTS (SELECT 1 FROM ars_historical_payable_activations) AND NOT EXISTS (SELECT 1 FROM ars_historical_payable_payments) AND NOT EXISTS (SELECT 1 FROM customer_credit_payments) AND NOT EXISTS (SELECT 1 FROM ars_gl_sales_returns) AND NOT EXISTS (SELECT 1 FROM purchase_orders) AND NOT EXISTS (SELECT 1 FROM purchase_order_items) AND NOT EXISTS (SELECT 1 FROM supplier_payments)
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
       AND l.id='initial-stock-'||p.id AND l.reference_id IS NULL)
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
 ) AS matched;
\else
\echo identity-mismatch
\endif
ROLLBACK;
