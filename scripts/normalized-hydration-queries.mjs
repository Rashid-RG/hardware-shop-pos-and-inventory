// The exact SELECT inventory used by normal and protected POS hydration.
export const normalizedHydrationQueries=Object.freeze([
 "SELECT * FROM users ORDER BY email",
 "SELECT * FROM products ORDER BY id",
 "SELECT * FROM suppliers ORDER BY id",
 "SELECT * FROM customers ORDER BY id",
 "SELECT * FROM employees ORDER BY id",
 "SELECT t.*, d.due_date::text AS credit_due_date FROM sales_transactions t LEFT JOIN ars_invoice_due_dates d ON d.shop_id=t.shop_id AND d.invoice_id=t.id ORDER BY t.date DESC",
 "SELECT * FROM sales_transaction_items ORDER BY id DESC",
 "SELECT * FROM purchase_orders ORDER BY date DESC",
 "SELECT * FROM purchase_order_items ORDER BY id DESC",
 "SELECT * FROM stock_logs ORDER BY date DESC",
 "SELECT * FROM activity_logs ORDER BY date DESC",
 "SELECT * FROM store_settings WHERE id = 'default' LIMIT 1",
 "SELECT * FROM manual_expenses ORDER BY date DESC",
 "SELECT * FROM supplier_payments ORDER BY date DESC",
 "SELECT * FROM quotations ORDER BY date DESC",
 "SELECT * FROM cash_shifts ORDER BY opened_at DESC",
 "SELECT * FROM customer_credit_payments ORDER BY date DESC",
 "SELECT * FROM invoice_print_logs ORDER BY printed_at DESC"
]);

import {createHash} from 'node:crypto';
// Rehearsal only: execute the same SELECTs, retain counts and no row contents.
// Must be called on the stopped-instance maintenance client's fenced transaction.
export async function rehearseNormalizedHydration(client,assertProtected){
 if(typeof client?.query!=='function'||typeof assertProtected!=='function')throw Error('Protected hydration rehearsal required.');
 const counts=[];
 for(const sql of normalizedHydrationQueries){
  await assertProtected();
  const result=await client.query(sql);
  if(!Number.isSafeInteger(result?.rowCount)||result.rowCount<0||!Array.isArray(result.rows)||result.rows.length!==result.rowCount)throw Error('Invalid hydration query observation.');
  counts.push(result.rowCount);
 }
 await assertProtected();
 // Same domain-data presence test as the actual normalized loader.
 if(![0,1,2,3,4,5,7].some(i=>counts[i]>0))throw Error('Existing normalized business state required.');
 return Object.freeze({state:'hydration-selects-verified',queryCount:counts.length,observationDigest:createHash('sha256').update(JSON.stringify([normalizedHydrationQueries,counts])).digest('hex'),applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false});
}
