import type {Pool,PoolClient} from 'pg';

/** Additive indexes for bill allocation, ordered line loading and stock history.
 * Run inside the existing protected schema initialization boundary. No new
 * recovery stage, table rewrite, unique constraint or historical backfill. */
export async function initOperationalDatabaseIndexes(db:Pool|PoolClient){
 await db.query(`
 CREATE INDEX IF NOT EXISTS ars_sales_shop_date ON sales_transactions(shop_id,date DESC,id);
 CREATE INDEX IF NOT EXISTS ars_sales_credit_customer ON sales_transactions(shop_id,customer_id,date,id) WHERE payment_method='Credit Account' AND status='Completed';
 CREATE INDEX IF NOT EXISTS ars_sales_items_transaction ON sales_transaction_items(transaction_id,id);
 CREATE INDEX IF NOT EXISTS ars_purchase_shop_supplier ON purchase_orders(shop_id,supplier_id,date DESC,id);
 CREATE INDEX IF NOT EXISTS ars_purchase_items_order ON purchase_order_items(purchase_order_id,id);
 CREATE INDEX IF NOT EXISTS ars_customer_payment_bill ON customer_credit_payments(shop_id,customer_id,invoice_id,date,id);
 CREATE INDEX IF NOT EXISTS ars_customer_payment_invoice ON customer_credit_payments(shop_id,invoice_id,date,id) WHERE invoice_id IS NOT NULL;
 CREATE INDEX IF NOT EXISTS ars_supplier_payment_order ON supplier_payments(shop_id,purchase_order_id,date,id);
 CREATE INDEX IF NOT EXISTS ars_stock_history_product ON stock_logs(shop_id,product_id,date DESC,id);
 CREATE INDEX IF NOT EXISTS ars_invoice_print_transaction ON invoice_print_logs(shop_id,transaction_id,print_sequence);
 `);
}

/** Read-only count of suspect legacy links for a single shop. A nonzero count
 * requires investigation, not automatic reassignment/deletion. Header-owned
 * lines inherit their scope from the parent; NULL customer/invoice/PO links
 * may be intentional. No customer names or transaction contents are returned.
 * This is a focused relationship audit, not proof of accounting completeness. */
export async function auditOperationalRelationships(db:Pool|PoolClient,shopId:string){
 if(typeof shopId!=='string'||!shopId.trim())throw Error('Shop is required for relationship audit.');
 const result=await db.query(`
 SELECT 'sale_customer' AS check_name,COUNT(*)::text AS count FROM sales_transactions t LEFT JOIN customers c ON c.id=t.customer_id WHERE t.shop_id=$1 AND t.customer_id IS NOT NULL AND (c.id IS NULL OR c.shop_id IS DISTINCT FROM t.shop_id)
 UNION ALL SELECT 'sale_item_product',COUNT(*)::text FROM sales_transaction_items i JOIN sales_transactions t ON t.id=i.transaction_id LEFT JOIN products p ON p.id=i.product_id WHERE t.shop_id=$1 AND (p.id IS NULL OR p.shop_id IS DISTINCT FROM t.shop_id)
 UNION ALL SELECT 'purchase_supplier',COUNT(*)::text FROM purchase_orders o LEFT JOIN suppliers s ON s.id=o.supplier_id WHERE o.shop_id=$1 AND (s.id IS NULL OR s.shop_id IS DISTINCT FROM o.shop_id)
 UNION ALL SELECT 'purchase_item_product',COUNT(*)::text FROM purchase_order_items i JOIN purchase_orders o ON o.id=i.purchase_order_id LEFT JOIN products p ON p.id=i.product_id WHERE o.shop_id=$1 AND (p.id IS NULL OR p.shop_id IS DISTINCT FROM o.shop_id)
 UNION ALL SELECT 'customer_payment_customer',COUNT(*)::text FROM customer_credit_payments p LEFT JOIN customers c ON c.id=p.customer_id WHERE p.shop_id=$1 AND (c.id IS NULL OR c.shop_id IS DISTINCT FROM p.shop_id)
 UNION ALL SELECT 'customer_payment_invoice',COUNT(*)::text FROM customer_credit_payments p LEFT JOIN sales_transactions t ON t.id=p.invoice_id WHERE p.shop_id=$1 AND p.invoice_id IS NOT NULL AND (t.id IS NULL OR t.shop_id IS DISTINCT FROM p.shop_id OR t.customer_id IS DISTINCT FROM p.customer_id)
 UNION ALL SELECT 'supplier_payment_supplier',COUNT(*)::text FROM supplier_payments p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.shop_id=$1 AND (s.id IS NULL OR s.shop_id IS DISTINCT FROM p.shop_id)
 UNION ALL SELECT 'supplier_payment_order',COUNT(*)::text FROM supplier_payments p LEFT JOIN purchase_orders o ON o.id=p.purchase_order_id WHERE p.shop_id=$1 AND p.purchase_order_id IS NOT NULL AND (o.id IS NULL OR o.shop_id IS DISTINCT FROM p.shop_id OR o.supplier_id IS DISTINCT FROM p.supplier_id)
 UNION ALL SELECT 'stock_history_product',COUNT(*)::text FROM stock_logs l LEFT JOIN products p ON p.id=l.product_id WHERE l.shop_id=$1 AND (p.id IS NULL OR p.shop_id IS DISTINCT FROM l.shop_id)
 UNION ALL SELECT 'invoice_print_transaction',COUNT(*)::text FROM invoice_print_logs l LEFT JOIN sales_transactions t ON t.id=l.transaction_id WHERE l.shop_id=$1 AND (t.id IS NULL OR t.shop_id IS DISTINCT FROM l.shop_id)
 `,[shopId]);
 return {shopId,checks:result.rows.map(r=>({check:r.check_name,count:String(r.count)})),requiresReview:result.rows.some(r=>r.count!=='0'),complete:false};
}


/** Catalog inventory for the active schema only. No DDL or row contents.
 * Legacy nullable scope and unvalidated constraints are findings, not repairs. */
export async function auditOperationalSchema(db:Pool|PoolClient){
 const tables=['products','customers','suppliers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','customer_credit_payments','supplier_payments','stock_logs','invoice_print_logs'];
 const columns=(await db.query(`
 SELECT c.table_name AS "table",c.column_name AS "column",c.data_type AS "type",
 c.is_nullable='YES' AS nullable FROM information_schema.columns c
 WHERE c.table_schema=current_schema() AND c.table_name=ANY($1::text[])
 ORDER BY c.table_name,c.ordinal_position`,[tables])).rows;
 const constraints=(await db.query(`
 SELECT r.relname AS "table",c.conname AS name,c.contype AS kind,c.convalidated AS validated,
 pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
 JOIN pg_namespace n ON n.oid=r.relnamespace
 WHERE n.nspname=current_schema() AND r.relname=ANY($1::text[])
 ORDER BY r.relname,c.conname`,[tables])).rows;
 const indexes=(await db.query(`
 SELECT r.relname AS "table",i.relname AS name,x.indisvalid AS valid,x.indisready AS ready,
 pg_get_indexdef(i.oid) AS definition FROM pg_index x JOIN pg_class r ON r.oid=x.indrelid
 JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_namespace n ON n.oid=r.relnamespace
 WHERE n.nspname=current_schema() AND r.relname=ANY($1::text[]) ORDER BY r.relname,i.relname`,[tables])).rows;
 const missingTables=tables.filter(t=>!columns.some(c=>c.table===t));
 const missingPrimaryKeys=tables.filter(t=>!constraints.some(c=>c.table===t&&c.kind==='p'));
 const nullableShopColumns=columns.filter(c=>c.column==='shop_id'&&c.nullable).map(c=>c.table);
 return {tables,columns,constraints,indexes,missingTables,missingPrimaryKeys,nullableShopColumns,
 unvalidatedConstraints:constraints.filter(c=>!c.validated).map(c=>({table:c.table,name:c.name})),
 invalidIndexes:indexes.filter(i=>!i.valid||!i.ready).map(i=>({table:i.table,name:i.name})),complete:false};
}
