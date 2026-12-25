-- Read-only Dell TEST snapshot. No clearance, evidence writes or live restore.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SELECT current_database()='hardware_pos_ars' AND system_identifier::text=:'cluster'
 AND (SELECT oid::text FROM pg_database WHERE datname=current_database())=:'oid'
 AS identity_ok FROM pg_control_system() \gset
\if :identity_ok
SELECT
 NOT EXISTS (SELECT 1 FROM ars_gl_cutover) AND NOT EXISTS (SELECT 1 FROM ars_gl_account_mappings) AND NOT EXISTS (SELECT 1 FROM ars_gl_journals) AND NOT EXISTS (SELECT 1 FROM ars_gl_lines) AND NOT EXISTS (SELECT 1 FROM ars_business_partners) AND NOT EXISTS (SELECT 1 FROM ars_partner_capital_entries) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_obligations) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_receipt_allocations) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_settlements) AND NOT EXISTS (SELECT 1 FROM ars_gl_import_obligation_reviews) AND NOT EXISTS (SELECT 1 FROM ars_gl_payroll_accruals) AND NOT EXISTS (SELECT 1 FROM ars_gl_employee_advance_disbursements) AND NOT EXISTS (SELECT 1 FROM ars_gl_employee_advance_recoveries) AND NOT EXISTS (SELECT 1 FROM ars_gl_salary_payments) AND NOT EXISTS (SELECT 1 FROM ars_gl_statutory_settlements) AND NOT EXISTS (SELECT 1 FROM ars_financial_movements) AND NOT EXISTS (SELECT 1 FROM ars_customer_cheques) AND NOT EXISTS (SELECT 1 FROM ars_customer_cheque_events) AND NOT EXISTS (SELECT 1 FROM ars_supplier_cheques) AND NOT EXISTS (SELECT 1 FROM ars_supplier_cheque_events) AND NOT EXISTS (SELECT 1 FROM ars_historical_receivable_activations) AND NOT EXISTS (SELECT 1 FROM ars_historical_receivable_payments) AND NOT EXISTS (SELECT 1 FROM ars_historical_payable_activations) AND NOT EXISTS (SELECT 1 FROM ars_historical_payable_payments) AND NOT EXISTS (SELECT 1 FROM customer_credit_payments) AND NOT EXISTS (SELECT 1 FROM ars_gl_sales_returns) AND NOT EXISTS (SELECT 1 FROM purchase_orders) AND NOT EXISTS (SELECT 1 FROM purchase_order_items) AND NOT EXISTS (SELECT 1 FROM supplier_payments)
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
 ) AS matched;
\else
\echo identity-mismatch
\endif
ROLLBACK;
