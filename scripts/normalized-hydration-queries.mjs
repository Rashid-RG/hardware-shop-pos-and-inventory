// The exact SELECT inventory used by normal and protected POS hydration.
export const normalizedHydrationQueries=Object.freeze([
 "SELECT *, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS created_at_exact FROM users ORDER BY email",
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
// Canonical type-aware encoding. Never retain individual row hashes.
function canonical(value){
 if(value===null)return ['null'];
 if(value instanceof Date){if(!Number.isFinite(value.getTime()))throw Error('Invalid hydration date.');return ['date',value.toISOString()];}
 if(Buffer.isBuffer(value))return ['bytes',value.toString('base64')];
 if(Array.isArray(value))return ['array',value.map(canonical)];
 if(typeof value==='object'&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null))return ['object',Object.keys(value).sort().map(k=>[k,canonical(value[k])])];
 if(typeof value==='number'){if(!Number.isFinite(value))throw Error('Invalid hydration number.');return ['number',Object.is(value,-0)?'-0':String(value)];}
 if(['string','boolean','bigint'].includes(typeof value))return [typeof value,String(value)];
 throw Error('Unsupported hydration value.');
}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function hydrationQueryEvidence(result){
 if(!Number.isSafeInteger(result?.rowCount)||result.rowCount<0||!Array.isArray(result.rows)||result.rows.length!==result.rowCount)throw Error('Invalid hydration query observation.');
 // Equal ORDER BY keys may reorder, but duplicates and changed values
 // must change the multiset digest.
 return {rowCount:result.rowCount,rowsDigest:digest(result.rows.map(row=>digest(canonical(row))).sort())};
}
export function hydrationObservationDigest(evidence){
 if(!Array.isArray(evidence)||evidence.length!==normalizedHydrationQueries.length||evidence.some(e=>!Number.isSafeInteger(e?.rowCount)||e.rowCount<0||typeof e.rowsDigest!=='string'||! /^[a-f0-9]{64}$/.test(e.rowsDigest)))throw Error('Incomplete hydration evidence.');
 return digest(['ARS normalized hydration content v2',normalizedHydrationQueries,evidence.map(e=>[e.rowCount,e.rowsDigest])]);
}
// Rehearsal only: retain one combined digest and no row contents.
// Must be called on the stopped-instance maintenance client's fenced transaction.
export async function rehearseNormalizedHydration(client,assertProtected){
 if(typeof client?.query!=='function'||typeof assertProtected!=='function')throw Error('Protected hydration rehearsal required.');
 const evidence=[];
 for(const sql of normalizedHydrationQueries){
  await assertProtected();
  const result=await client.query(sql);
  evidence.push(hydrationQueryEvidence(result));
 }
 await assertProtected();
 // Same domain-data presence test as the actual normalized loader.
 if(![0,1,2,3,4,5,7].some(i=>evidence[i].rowCount>0))throw Error('Existing normalized business state required.');
 return Object.freeze({state:'hydration-selects-verified',queryCount:evidence.length,observationVersion:2,observationDigest:hydrationObservationDigest(evidence),applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false});
}
