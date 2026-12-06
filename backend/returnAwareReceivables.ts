import type {PoolClient} from 'pg';
import {moneyCents} from './generalLedger';

/** Original invoice total is immutable. Cash collections and return credits are distinct. */
export function invoiceReceivableCents(total:number,paid:number,returned:number):number{
 if(![total,paid,returned].every(Number.isSafeInteger)||total<0||paid<0||returned<0||paid>total||returned>total-paid)throw Error('Invoice receivable requires reconciliation.');
 return total-paid-returned;
}

/** Caller holds invoice and customer locks. Return credits are posted immutable records. */
export async function readInvoiceReturnReduction(client:PoolClient,shopId:string,customerId:string,invoiceId:string,collectionDay:string):Promise<number>{
 const row=(await client.query('SELECT COALESCE(SUM(receivable_reduction),0)::text AS reduction,MAX(return_date)::text AS last_day FROM ars_gl_sales_returns WHERE shop_id=$1 AND customer_id=$2 AND invoice_id=$3',[shopId,customerId,invoiceId])).rows[0];
 if(!row||(row.last_day&&collectionDay<row.last_day))throw Error('Collection date precedes a posted sales return.');
 const cents=Number(moneyCents(row.reduction));
 if(!Number.isSafeInteger(cents))throw Error('Invoice receivable requires reconciliation.');
 return cents;
}
