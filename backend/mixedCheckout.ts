import type {PoolClient} from 'pg';
import {postFinancialJournal} from './financialJournalPosting';
import {chequeAmountCents} from '../src/utils/checkoutCheque';
import type {ImmediateCheckoutPayment} from '../src/utils/mixedCheckout';
/** Caller holds the invoice and customer locks, and owns the encompassing transaction.
 * Original sale journal must be recorded first, at the full receivable amount.
 * Immediate funds are represented as linked collections, never a second sale. */
export async function recordImmediateCheckoutPayments(c:PoolClient,input:{shopId:string;invoiceId:string;customerId:string;actor:string;day:string;payments:ImmediateCheckoutPayment[]}){
 const {shopId,invoiceId,customerId,actor,day,payments}=input;
 const invoice=(await c.query("SELECT total,invoice_number FROM sales_transactions WHERE shop_id=$1 AND id=$2 AND customer_id=$3 AND payment_method='Credit Account' AND status='Completed' FOR UPDATE",[shopId,invoiceId,customerId])).rows[0];
 const customer=(await c.query('SELECT name,credit_balance FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
 if(!invoice||!customer)throw Error('Matching credit invoice and customer required.');
 if((await c.query('SELECT 1 FROM customer_credit_payments WHERE shop_id=$1 AND invoice_id=$2 LIMIT 1',[shopId,invoiceId])).rowCount)throw Error('Mixed payment invoice already has collections.');
 const total=chequeAmountCents(Number(invoice.total));
 const received=payments.reduce((sum,row)=>sum+chequeAmountCents(row.amount),0);
 if(received<=0||received>=total||Number(customer.credit_balance)*100+0.001<received)throw Error('Mixed payment exceeds permitted debt allocation.');
 // Lock accounts in a deterministic order before creating any movements.
 for(const row of [...payments].sort((a,b)=>a.accountId.localeCompare(b.accountId))){
  const a=(await c.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active=TRUE FOR UPDATE',[shopId,row.accountId])).rows[0];
  if(a?.kind!==(row.method==='Cash'?'Office Cash':'Bank'))throw Error('Select an active matching mixed payment account.');
 }
 let paid=0;
 for(const [index,row] of payments.entries()){
  const cents=chequeAmountCents(row.amount),id='checkout-payment-'+invoiceId+'-'+index;
  const receipt={invoiceNumber:invoice.invoice_number,invoiceTotal:total/100,previousPayments:paid/100,balanceAfter:(total-paid-cents)/100};
  await c.query("INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method,note,created_by,invoice_id,receipt_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)",[id,shopId,customerId,customer.name,row.amount,day,row.method,'Immediate invoice payment',actor,invoiceId,JSON.stringify(receipt)]);
  await c.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,$4,'Customer Collection',$5,$6,$7,$8)",['collection-'+id,shopId,row.accountId,row.amount,id,actor,day,invoice.invoice_number]);
  await postFinancialJournal(c,shopId,id,'CustomerCollection');
  paid+=cents;
 }
 const changed=await c.query('UPDATE customers SET credit_balance=credit_balance-$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3 AND credit_balance>=$1',[paid/100,shopId,customerId]);
 if(changed.rowCount!==1)throw Error('Mixed payment customer balance changed.');
 await c.query("UPDATE sales_transactions SET payment_status='PARTIALLY PAID' WHERE shop_id=$1 AND id=$2",[shopId,invoiceId]);
 return {received:paid/100,outstanding:(total-paid)/100};
}
