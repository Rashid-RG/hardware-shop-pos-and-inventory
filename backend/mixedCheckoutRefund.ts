import type {PoolClient} from 'pg';
import {moneyCents} from './generalLedger';
import {readCheckoutPaymentSummary} from '../src/utils/mixedCheckout';
import {reverseJournal} from './ledgerPosting';
import {reconcileOriginalSale} from './salesReturnReconciliation';

type OriginalPayment={id:string;method:string;amount:string};
export function originalMixedRefundPlan(invoiceId:string,total:number,snapshot:unknown,payments:OriginalPayment[]){
 const summary=readCheckoutPaymentSummary(snapshot,total);
 if(!summary||summary.cash+summary.bankTransfer<=0||summary.outstandingAtIssue<=0)throw Error('Mixed invoice payment snapshot requires reconciliation.');
 const expected=new Map([['Cash',Math.round(summary.cash*100)],['Bank Transfer',Math.round(summary.bankTransfer*100)]].filter(([,v])=>Number(v)>0) as [string,number][]);
 const seen=new Set<string>();
 if(payments.length!==expected.size)throw Error('Reconcile customer payments before refunding this credit invoice.');
 for(const p of payments){
  if(!['checkout-payment-'+invoiceId+'-0','checkout-payment-'+invoiceId+'-1'].includes(p.id)||seen.has(p.method)||!expected.has(p.method)||moneyCents(p.amount)!==BigInt(expected.get(p.method)!))throw Error('Reconcile customer payments before refunding this credit invoice.');
  seen.add(p.method);
 }
 return {outstandingCents:Math.round(summary.outstandingAtIssue*100),receivedCents:Math.round(summary.cash*100)+Math.round(summary.bankTransfer*100)};
}

/** Full cancellation only, before any later collection or cleared cheque.
 * Caller holds invoice and customer locks and owns the enclosing transaction. */
export async function refundOriginalMixedCollections(c:PoolClient,input:{shopId:string;invoice:any;actor:string;reason:string;confirmed:boolean;previewOnly?:boolean}){
 const {shopId,invoice,actor,reason,confirmed}=input,invoiceId=invoice.id,customerId=invoice.customer_id;
 const raw=invoice.wholesale_meta?.checkoutPaymentSummary;
 if(raw===undefined)return;
 const summary=readCheckoutPaymentSummary(raw,Number(invoice.total));
 if(!summary)throw Error('Mixed invoice payment snapshot requires reconciliation.');
 if(!summary.cash&&!summary.bankTransfer)return;
 if(invoice.status!=='Completed'||invoice.payment_method!=='Credit Account'||!customerId||customerId==='cust-walkin')throw Error('Mixed invoice requires reconciliation.');
 const day=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 const saleDay=(await c.query("SELECT (date AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM sales_transactions WHERE shop_id=$1 AND id=$2",[shopId,invoiceId])).rows[0].day;
 if(day<saleDay)throw Error('Refund date precedes the invoice.');
 const pending=(await c.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND (invoice_id=$3 OR (invoice_id IS NULL AND historical_bill_id IS NULL)) AND status IN ('Received','Deposited','Cleared') LIMIT 1",[shopId,customerId,invoiceId])).rowCount;
 if(pending)throw Error('Resolve pending customer cheques or reconcile cleared cheques before refunding this credit invoice.');
 if((await c.query('SELECT 1 FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND invoice_id IS NULL LIMIT 1',[shopId,customerId])).rowCount)throw Error('Reconcile customer payments before refunding this credit invoice.');
 const payments=(await c.query('SELECT id,customer_id,payment_method AS method,amount::text,date::text AS day FROM customer_credit_payments WHERE shop_id=$1 AND invoice_id=$2 ORDER BY id',[shopId,invoiceId])).rows;
 if(payments.some(p=>p.customer_id!==customerId||p.day!==saleDay))throw Error('Reconcile customer payments before refunding this credit invoice.');
 const plan=originalMixedRefundPlan(invoiceId,Number(invoice.total),raw,payments);
 if(!confirmed&&!input.previewOnly)throw Error('Confirm refund of the original cash and bank amounts before recording this mixed invoice cancellation.');
 const exposure=(await c.query("SELECT credit_balance-COALESCE((SELECT SUM(amount) FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND status IN ('Received','Deposited')),0)>=$3::numeric AS sufficient FROM customers WHERE shop_id=$1 AND id=$2",[shopId,customerId,plan.outstandingCents/100])).rows[0];
 if(!exposure?.sufficient)throw Error('Refund conflicts with other reserved customer debt.');
 if((await c.query("SELECT 1 FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind IN ('Invoice Payment','Invoice Refund') LIMIT 1",[shopId,invoiceId])).rowCount)throw Error('Mixed invoice financial movements require reconciliation.');
 const config=(await c.query('SELECT posting_enabled,cutover_date::text AS day FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0];
 const originalJournal=(await c.query("SELECT id FROM ars_gl_journals WHERE shop_id=$1 AND source_kind='Sale' AND source_id=$2",[shopId,invoiceId])).rows[0];
 if(!!config?.posting_enabled!==!!originalJournal)throw Error('Original sale accounting state requires reconciliation.');
 if(config?.posting_enabled){
  const original=await reconcileOriginalSale(c,shopId,invoiceId,day);
  const ar=(await c.query("SELECT a.code FROM ars_gl_account_mappings m JOIN ars_gl_accounts a ON a.shop_id=m.shop_id AND a.code=m.account_code WHERE m.shop_id=$1 AND m.mapping_kind='receivables' AND m.source_id='control' AND a.kind='Asset' AND a.active FOR SHARE OF a",[shopId])).rows[0];
  if(!ar)throw Error('Original sale receivables mapping requires reconciliation.');
  const lines=(await c.query('SELECT debit::text,credit::text FROM ars_gl_lines WHERE shop_id=$1 AND journal_id=$2 AND account_code=$3',[shopId,original.journalId,ar.code])).rows;
  if(lines.reduce((sum,line)=>sum+moneyCents(line.debit)-moneyCents(line.credit),0n)!==original.total)throw Error('Original mixed invoice receivable journal requires reconciliation.');
 }
 const movements=[];
 for(const p of payments){
  const rows=(await c.query("SELECT account_id,amount::text,effective_date::text AS day FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind='Customer Collection'",[shopId,p.id])).rows;
  if(rows.length!==1||moneyCents(rows[0].amount)!==moneyCents(p.amount)||rows[0].day!==p.day)throw Error('Original mixed payment movement requires reconciliation.');
  const journal=(await c.query("SELECT id,posting_date::text AS day FROM ars_gl_journals WHERE shop_id=$1 AND source_kind='CustomerCollection' AND source_id=$2",[shopId,p.id])).rows[0];
  if(!!journal!==!!config?.posting_enabled||(journal&&journal.day!==p.day))throw Error('Original mixed payment journal requires reconciliation.');
  if((await c.query("SELECT 1 FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind='Invoice Refund'",[shopId,p.id])).rowCount)throw Error('Original payment already refunded.');
  movements.push({...p,accountId:rows[0].account_id,journalId:journal?.id});
 }
 if(new Set(movements.map(m=>m.accountId)).size!==movements.length)throw Error('Mixed refund requires distinct original accounts.');
 const destinations:{method:string;accountName:string;amount:number}[]=[];
 for(const m of movements.sort((a,b)=>a.accountId.localeCompare(b.accountId))){
  const account=(await c.query('SELECT kind,name FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active FOR UPDATE',[shopId,m.accountId])).rows[0];
  if(account?.kind!==(m.method==='Cash'?'Office Cash':'Bank'))throw Error('Original mixed payment account is inactive or changed.');
  const balance=(await c.query(`SELECT (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2 AND effective_date<=$4::date)-(SELECT COALESCE(SUM(amount),0) FROM ars_supplier_cheques WHERE shop_id=$1 AND bank_account_id=$2 AND status='Issued')-(SELECT COALESCE(SUM(amount),0) FROM ars_cash_handovers WHERE shop_id=$1 AND from_account_id=$2 AND status='Pending') >= $3::numeric AS sufficient`,[shopId,m.accountId,m.amount,day])).rows[0];
  if(!balance?.sufficient)throw Error('Insufficient recorded funds in the original mixed payment account.');
  destinations.push({method:m.method,accountName:String(account.name),amount:Number(m.amount)});
  if(m.journalId){
   const mappings=(await c.query("SELECT mapping_kind,account_code FROM ars_gl_account_mappings WHERE shop_id=$1 AND ((mapping_kind='receivables' AND source_id='control') OR (mapping_kind='financialAccount' AND source_id=$2))",[shopId,m.accountId])).rows;
   const ar=mappings.find(x=>x.mapping_kind==='receivables')?.account_code,asset=mappings.find(x=>x.mapping_kind==='financialAccount')?.account_code;
   const lines=(await c.query('SELECT account_code,debit::text,credit::text FROM ars_gl_lines WHERE shop_id=$1 AND journal_id=$2',[shopId,m.journalId])).rows;
   if(!ar||!asset||ar===asset||lines.length!==2||!lines.some(x=>x.account_code===ar&&moneyCents(x.credit)===moneyCents(m.amount)&&moneyCents(x.debit)===0n)||!lines.some(x=>x.account_code===asset&&moneyCents(x.debit)===moneyCents(m.amount)&&moneyCents(x.credit)===0n))throw Error('Original mixed payment journal requires reconciliation.');
  }
 }
 if(input.previewOnly)return {...plan,destinations};
 for(const m of movements){
  await c.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,-$4::numeric,'Invoice Refund',$5,$6,$7,$8)",['invoice-out-'+m.id,shopId,m.accountId,m.amount,m.id,actor,day,reason||'Mixed invoice refund']);
  if(m.journalId)await reverseJournal(c,{shopId,id:'refund-collection:'+m.id,originalId:m.journalId,postingDate:day,actor,reason:'Mixed invoice refund: '+invoiceId});
 }
 return {...plan,destinations};
}
