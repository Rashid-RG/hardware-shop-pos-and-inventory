import type {PoolClient} from 'pg';
import {createHash} from 'node:crypto';
import {moneyCents} from './generalLedger';
import {readCheckoutPaymentSummary} from '../src/utils/mixedCheckout';
import {reverseJournal} from './ledgerPosting';
import {reconcileOriginalSale,assertUnreversedSaleJournals} from './salesReturnReconciliation';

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

/** Verified original and later collections, including explicitly verified cleared cheques.
 * No partial-return allocation is inferred. All monetary arithmetic uses cents. */
export function collectedCreditRefundPlan(invoiceId:string,total:number,snapshot:unknown,payments:OriginalPayment[],verifiedChequePayments:ReadonlySet<string>=new Set()){
 const totalCents=Number(moneyCents(total.toFixed(2)));
 if(!Number.isFinite(total)||!Number.isSafeInteger(totalCents)||totalCents<=0||Math.abs(total*100-totalCents)>0.00001||!payments.length||payments.length>500)throw Error('Invoice payment history requires reconciliation.');
 const summary=snapshot===undefined?undefined:readCheckoutPaymentSummary(snapshot,total);
 if(snapshot!==undefined&&!summary)throw Error('Mixed invoice payment snapshot requires reconciliation.');
 const original=payments.filter(p=>p.id.startsWith('checkout-payment-'+invoiceId+'-'));
 if(summary&&(summary.cash||summary.bankTransfer))originalMixedRefundPlan(invoiceId,total,snapshot,original);
 else if(original.length)throw Error('Original checkout payment snapshot requires reconciliation.');
 const ids=new Set<string>();
 let received=0n;
 for(const p of payments){
  if(!p.id||ids.has(p.id)||(!['Cash','Bank Transfer'].includes(p.method)&&!(p.method==='Cheque'&&verifiedChequePayments.has(p.id))))throw Error('Reconcile customer payments before refunding this credit invoice.');
  const amount=moneyCents(p.amount);
  if(amount<=0n)throw Error('Invoice payment history requires reconciliation.');
  ids.add(p.id);received+=amount;
 }
 if(received>BigInt(totalCents))throw Error('Invoice payments exceed the original total.');
 return {receivedCents:Number(received),outstandingCents:totalCents-Number(received)};
}
type RefundMovement={id:string;method:string;amount:string;day:string;accountId:string;journalId?:string;chequeEvidence?:string[]};
type ClearedCheque={id:string;customer_id:string;invoice_id:string|null;historical_bill_id:string|null;status:string;payment_id:string|null;deposit_account_id:string|null;amount:string;received_day:string;due_day:string};
type ChequeEvent={id:string;previous_status:string|null;next_status:string;day:string};
export function verifyClearedRefundCheque(cheque:ClearedCheque,payment:OriginalPayment&{day:string},events:ChequeEvent[],customerId:string,invoiceId:string,refundDay:string){
 const fail=()=>{throw Error('Cleared cheque refund history requires reconciliation.');};
 if(cheque.status!=='Cleared'||cheque.customer_id!==customerId||cheque.invoice_id!==invoiceId||cheque.historical_bill_id||!cheque.deposit_account_id||cheque.payment_id!==payment.id||payment.id!=='cpay-cheque-'+cheque.id||payment.method!=='Cheque'||moneyCents(cheque.amount)!==moneyCents(payment.amount)||moneyCents(payment.amount)<=0n)fail();
 if(events.length!==3||new Set(events.map(e=>e.id)).size!==3)fail();
 const received=events.find(e=>e.next_status==='Received'),deposited=events.find(e=>e.next_status==='Deposited'),cleared=events.find(e=>e.next_status==='Cleared');
 if(!received||!deposited||!cleared||received.previous_status!==null||deposited.previous_status!=='Received'||cleared.previous_status!=='Deposited'||received.day!==cheque.received_day||deposited.day<cheque.received_day||deposited.day<cheque.due_day||cleared.day<deposited.day||cleared.day!==payment.day||cleared.day>refundDay)fail();
 return {accountId:cheque.deposit_account_id!,evidence:[cheque.id,received!.id,deposited!.id,cleared!.id,cheque.received_day,cheque.due_day,deposited!.day,cleared!.day]};
}
export function refundReviewFingerprint(shopId:string,invoiceId:string,plan:{receivedCents:number;outstandingCents:number},movements:RefundMovement[]){
 const rows=[...movements].sort((a,b)=>a.id.localeCompare(b.id)).map(m=>[m.id,m.method,m.amount,m.day,m.accountId,m.journalId||null,m.chequeEvidence||null]);
 return createHash('sha256').update(JSON.stringify([shopId,invoiceId,plan.receivedCents,plan.outstandingCents,rows])).digest('hex');
}
export function groupRefundAccounts(movements:RefundMovement[]){
 const groups=new Map<string,{accountId:string;method:string;amountCents:bigint;chequeCents:bigint}>();
 for(const m of movements){
  const prior=groups.get(m.accountId);
  const method=m.method==='Cheque'?'Bank Transfer':m.method;
  if(prior&&prior.method!==method)throw Error('Refund account methods require reconciliation.');
  groups.set(m.accountId,{accountId:m.accountId,method,amountCents:(prior?.amountCents||0n)+moneyCents(m.amount),chequeCents:(prior?.chequeCents||0n)+(m.method==='Cheque'?moneyCents(m.amount):0n)});
 }
 return [...groups.values()].sort((a,b)=>a.accountId.localeCompare(b.accountId));
}
/** Caller holds invoice and customer locks and owns the enclosing transaction. */
export async function refundOriginalMixedCollections(c:PoolClient,input:{shopId:string;invoice:any;actor:string;reason:string;confirmed:boolean;previewOnly?:boolean;expectedReview?:unknown}){
 const {shopId,invoice,actor,reason,confirmed}=input,invoiceId=invoice.id,customerId=invoice.customer_id;
 const raw=invoice.wholesale_meta?.checkoutPaymentSummary;
 if(invoice.status!=='Completed'||invoice.payment_method!=='Credit Account'||!customerId||customerId==='cust-walkin')throw Error('Credit invoice requires reconciliation.');
 const summary=raw===undefined?undefined:readCheckoutPaymentSummary(raw,Number(invoice.total));
 if(raw!==undefined&&!summary)throw Error('Mixed invoice payment snapshot requires reconciliation.');
 const payments=(await c.query('SELECT id,customer_id,payment_method AS method,amount::text,date::text AS day FROM customer_credit_payments WHERE shop_id=$1 AND invoice_id=$2 ORDER BY id',[shopId,invoiceId])).rows;
 if(!payments.length&&!summary?.cash&&!summary?.bankTransfer)return;
 const day=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 const saleDay=(await c.query("SELECT (date AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM sales_transactions WHERE shop_id=$1 AND id=$2",[shopId,invoiceId])).rows[0].day;
 if(day<saleDay)throw Error('Refund date precedes the invoice.');
 const pending=(await c.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND (invoice_id=$3 OR (invoice_id IS NULL AND historical_bill_id IS NULL)) AND status IN ('Received','Deposited') LIMIT 1",[shopId,customerId,invoiceId])).rowCount;
 if(pending)throw Error('Resolve pending customer cheques before refunding this credit invoice.');
 // Cleared status is terminal in the cheque state machine. Do not lock cheque
 // rows after invoice/customer locks (clearance acquires those in reverse order).
 const cleared=(await c.query("SELECT id,customer_id,invoice_id,historical_bill_id,status,payment_id,deposit_account_id,amount::text,received_date::text AS received_day,due_date::text AS due_day FROM ars_customer_cheques WHERE shop_id=$1 AND status='Cleared' AND (invoice_id=$2 OR (customer_id=$3 AND invoice_id IS NULL AND historical_bill_id IS NULL) OR payment_id=ANY($4::text[])) ORDER BY id",[shopId,invoiceId,customerId,payments.map(p=>p.id)])).rows as ClearedCheque[];
 const verifiedCheques=new Map<string,{accountId:string;evidence:string[]}>();
 for(const cheque of cleared){
  const payment=payments.find(p=>p.id===cheque.payment_id);
  if(!payment||verifiedCheques.has(payment.id))throw Error('Cleared cheque refund history requires reconciliation.');
  const events=(await c.query('SELECT id,previous_status,next_status,effective_date::text AS day FROM ars_customer_cheque_events WHERE shop_id=$1 AND cheque_id=$2',[shopId,cheque.id])).rows;
  verifiedCheques.set(payment.id,verifyClearedRefundCheque(cheque,payment,events,customerId,invoiceId,day));
 }
 if((await c.query('SELECT 1 FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND invoice_id IS NULL LIMIT 1',[shopId,customerId])).rowCount)throw Error('Reconcile customer payments before refunding this credit invoice.');
 if(payments.some(p=>p.customer_id!==customerId||p.day<saleDay||p.day>day||(p.id.startsWith('checkout-payment-'+invoiceId+'-')&&p.day!==saleDay)))throw Error('Reconcile customer payments before refunding this credit invoice.');
 const plan=collectedCreditRefundPlan(invoiceId,Number(invoice.total),raw,payments,new Set(verifiedCheques.keys()));
 if(!confirmed&&!input.previewOnly)throw Error('Confirm refund of the verified cash and bank amounts before recording this invoice cancellation.');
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
 const movements:RefundMovement[]=[];
 for(const p of payments){
  const rows=(await c.query("SELECT account_id,amount::text,effective_date::text AS day FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind='Customer Collection'",[shopId,p.id])).rows;
  if(rows.length!==1||moneyCents(rows[0].amount)!==moneyCents(p.amount)||rows[0].day!==p.day)throw Error('Original mixed payment movement requires reconciliation.');
  const journal=(await c.query("SELECT id,posting_date::text AS day FROM ars_gl_journals WHERE shop_id=$1 AND source_kind='CustomerCollection' AND source_id=$2",[shopId,p.id])).rows[0];
  if(!!journal!==!!config?.posting_enabled||(journal&&journal.day!==p.day))throw Error('Original mixed payment journal requires reconciliation.');
  if((await c.query("SELECT 1 FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind='Invoice Refund'",[shopId,p.id])).rowCount)throw Error('Original payment already refunded.');
  const cheque=verifiedCheques.get(p.id);
  if(cheque&&cheque.accountId!==rows[0].account_id)throw Error('Cleared cheque deposit account requires reconciliation.');
  movements.push({...p,accountId:rows[0].account_id,journalId:journal?.id,chequeEvidence:cheque?.evidence});
 }
 await assertUnreversedSaleJournals(c,shopId,movements.flatMap(m=>m.journalId?[m.journalId]:[]));
 const reviewFingerprint=refundReviewFingerprint(shopId,invoiceId,plan,movements);
 if(!input.previewOnly&&input.expectedReview!==reviewFingerprint)throw Error('Refund review changed or is missing. Reconcile the amounts before recording.');
 const destinations:{accountId:string;method:string;accountName:string;amount:number;clearedChequeAmount:number}[]=[];
 for(const group of groupRefundAccounts(movements)){
  const account=(await c.query('SELECT kind,name FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active FOR UPDATE',[shopId,group.accountId])).rows[0];
  if(account?.kind!==(group.method==='Cash'?'Office Cash':'Bank'))throw Error('Original mixed payment account is inactive or changed.');
  const balance=(await c.query(`SELECT (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2 AND effective_date<=$4::date)-(SELECT COALESCE(SUM(amount),0) FROM ars_supplier_cheques WHERE shop_id=$1 AND bank_account_id=$2 AND status='Issued')-(SELECT COALESCE(SUM(amount),0) FROM ars_cash_handovers WHERE shop_id=$1 AND from_account_id=$2 AND status='Pending') >= $3::numeric AS sufficient`,[shopId,group.accountId,Number(group.amountCents)/100,day])).rows[0];
  if(!balance?.sufficient)throw Error('Insufficient recorded funds in the original mixed payment account.');
  destinations.push({accountId:group.accountId,method:group.method,accountName:String(account.name),amount:Number(group.amountCents)/100,clearedChequeAmount:Number(group.chequeCents)/100});
 }
 for(const m of movements){
  if(m.journalId){
   const mappings=(await c.query("SELECT mapping_kind,account_code FROM ars_gl_account_mappings WHERE shop_id=$1 AND ((mapping_kind='receivables' AND source_id='control') OR (mapping_kind='financialAccount' AND source_id=$2))",[shopId,m.accountId])).rows;
   const ar=mappings.find(x=>x.mapping_kind==='receivables')?.account_code,asset=mappings.find(x=>x.mapping_kind==='financialAccount')?.account_code;
   const lines=(await c.query('SELECT account_code,debit::text,credit::text FROM ars_gl_lines WHERE shop_id=$1 AND journal_id=$2',[shopId,m.journalId])).rows;
   if(!ar||!asset||ar===asset||lines.length!==2||!lines.some(x=>x.account_code===ar&&moneyCents(x.credit)===moneyCents(m.amount)&&moneyCents(x.debit)===0n)||!lines.some(x=>x.account_code===asset&&moneyCents(x.debit)===moneyCents(m.amount)&&moneyCents(x.credit)===0n))throw Error('Original mixed payment journal requires reconciliation.');
  }
 }
 if(input.previewOnly)return {...plan,destinations,reviewFingerprint};
 for(const m of movements){
  await c.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,-$4::numeric,'Invoice Refund',$5,$6,$7,$8)",['invoice-out-'+m.id,shopId,m.accountId,m.amount,m.id,actor,day,m.method==='Cheque'?'Refund of cleared cheque collection '+m.id+(reason?' — '+reason:''):reason||'Mixed invoice refund']);
  if(m.journalId)await reverseJournal(c,{shopId,id:'refund-collection:'+m.id,originalId:m.journalId,postingDate:day,actor,reason:'Mixed invoice refund: '+invoiceId});
 }
 return {...plan,destinations,reviewFingerprint};
}
