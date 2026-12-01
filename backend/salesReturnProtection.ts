import type {PoolClient} from 'pg';

/** Caller holds the original invoice row lock. Full reversals and legacy cheque
 * allocation cannot safely operate on already partially returned invoices. */
export async function assertNoPriorPartialSalesReturn(client:PoolClient,shopId:string,invoiceId:string){
 const result=await client.query('SELECT 1 FROM ars_gl_sales_returns WHERE shop_id=$1 AND invoice_id=$2 LIMIT 1',[shopId,invoiceId]);
 if(result.rowCount)throw Error('Invoice has a partial sales return. Reconcile remaining stock and receivables before a full refund or new cheque.');
}

/** Caller holds the customer row lock. Pending cheques reserve customer debt;
 * keep partial returns fail-closed until all customer allocations are return-aware. */
export async function assertNoPendingCustomerChequesForPartialReturn(client:PoolClient,shopId:string,customerId:string){
 const result=await client.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND status IN ('Received','Deposited') LIMIT 1",[shopId,customerId]);
 if(result.rowCount)throw Error('Resolve pending customer cheques before recording a partial sales return.');
}
