// A settlement notice is not a generic zero-balance notification.
// Called only inside a trusted, locked collection transaction, after posting.
import {createHash} from 'node:crypto';
import {holdCustomerSettledEmail} from './customerEmailDelivery.mjs';
const cents=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0?Math.round(n*100):null;
export function settledTransition({previousBalance,collectedAmount,afterBalance}){
 const before=cents(previousBalance),paid=cents(collectedAmount),after=cents(afterBalance);
 return before!==null&&before>0&&paid===before&&after===0;
}
export function cleanSettledAging(aging,customerId){
 return typeof aging?.asOf==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(aging.asOf)&&Array.isArray(aging.customers)&&Array.isArray(aging.invoices)&&!aging.customers.some(c=>c.id===customerId)&&!aging.invoices.some(i=>i.customer_id===customerId);
}
export async function holdSettledCollection(c,{shopId,customerId,collectionId,sourceKind,previousBalance,collectedAmount,afterBalance},readAging){
 if(!shopId||!customerId||customerId==='cust-walkin'||!collectionId||!['payment','fifo'].includes(sourceKind)||!settledTransition({previousBalance,collectedAmount,afterBalance})||typeof readAging!=='function')return false;
 const customer=(await c.query('SELECT credit_balance FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
 if(!customer||customer.credit_balance==null||Number(customer.credit_balance)!==0)return false;
 // A single receipt must be allocated to a named bill and actually collected.
 // FIFO's immutable result is written only after all allocations are posted.
 const evidence=sourceKind==='payment'?await c.query("SELECT p.date::text AS day FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.id=$3 AND p.amount=$4 AND (p.invoice_id IS NOT NULL OR EXISTS(SELECT 1 FROM ars_historical_receivable_payments h WHERE h.shop_id=p.shop_id AND h.payment_id=p.id)) AND EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount) AND (p.payment_method IN ('Cash','Bank Transfer') OR (p.payment_method='Cheque' AND EXISTS(SELECT 1 FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.customer_id=p.customer_id AND q.payment_id=p.id AND q.amount=p.amount AND q.status='Cleared')))",[shopId,customerId,collectionId,collectedAmount]):await c.query("SELECT result->>'day' AS day FROM ars_fifo_collections WHERE shop_id=$1 AND request_id=$3 AND input->>'customerId'=$2 AND (result->>'total')::numeric=$4 AND (result->>'balanceAfter')::numeric=0 AND input->>'method' IN ('Cash','Bank Transfer')",[shopId,customerId,collectionId,collectedAmount]);
 if(evidence.rows.length!==1)return false;
 const aging=await readAging(c,shopId);
 if(!cleanSettledAging(aging,customerId)||evidence.rows[0].day!==aging.asOf)return false;
 const sourceId=createHash('sha256').update(JSON.stringify(['ARS settled collection v1',shopId,sourceKind,collectionId])).digest('hex');
 await c.query("INSERT INTO ars_customer_settlement_email_evidence(shop_id,customer_id,source_id,source_kind,collection_id,previous_balance,collected_amount,settled_day) VALUES($1,$2,$3,$4,$5,$6,$7,$8::date) ON CONFLICT DO NOTHING",[shopId,customerId,sourceId,sourceKind,collectionId,previousBalance,collectedAmount,aging.asOf]);
 return holdCustomerSettledEmail(c,{shopId,customerId,sourceId});
}
