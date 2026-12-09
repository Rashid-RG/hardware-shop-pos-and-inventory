import type {PoolClient} from 'pg';
import {moneyCents} from './generalLedger';

/** Original invoice total is immutable. Cash collections and return credits are distinct. */
export function invoiceReceivableCents(total:number,paid:number,returned:number):number{
 if(![total,paid,returned].every(Number.isSafeInteger)||total<0||paid<0||returned<0||paid>total||returned>total-paid)throw Error('Invoice receivable requires reconciliation.');
 return total-paid-returned;
}

/** Caller holds invoice and customer locks. Return credits are posted immutable records. */
export async function readInvoiceReturnReduction(client:PoolClient,shopId:string,customerId:string,invoiceId:string,collectionDay:string):Promise<number>{
 const row=(await client.query(`SELECT COALESCE(SUM(r.receivable_reduction),0)::text AS reduction,MAX(r.return_date)::text AS last_day,
 COUNT(*) FILTER(WHERE r.customer_id IS DISTINCT FROM $2 OR NOT EXISTS(
 SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=r.shop_id AND j.id=r.journal_id AND j.source_kind='SalesReturn' AND j.source_id=r.id AND j.posting_date=r.return_date
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id)))::int AS invalid_count
 FROM ars_gl_sales_returns r WHERE r.shop_id=$1 AND r.invoice_id=$3`,[shopId,customerId,invoiceId])).rows[0];
 if(!row||(row.last_day&&collectionDay<row.last_day))throw Error('Collection date precedes a posted sales return.');
 if(row.invalid_count>0)throw Error('Sales return history requires reconciliation before collection.');
 const cents=Number(moneyCents(row.reduction));
 if(!Number.isSafeInteger(cents))throw Error('Invoice receivable requires reconciliation.');
 return cents;
}
