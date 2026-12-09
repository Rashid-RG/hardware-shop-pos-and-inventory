import type {Pool,PoolClient} from 'pg';
import {postFinancialJournal} from './financialJournalPosting';
import {createHash} from 'node:crypto';
import {customerEmailHeldStaging,holdCustomerFifoEmail} from './services/customerEmailDelivery.mjs';
import {holdSettledCollection} from './services/customerSettledEmail.mjs';
import {receivableAging} from './receivableAging';
import {invoiceReceivableCents,readInvoiceReturnReduction} from './returnAwareReceivables';
export async function initFifoCollections(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_fifo_collections(shop_id TEXT NOT NULL,request_id TEXT NOT NULL,actor TEXT NOT NULL,input JSONB NOT NULL,result JSONB NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,request_id))`);
}
const cents=(n:unknown)=>Math.round(Number(n)*100);
function storedCents(n:unknown){const v=Number(n),c=cents(n);if(n==null||!Number.isSafeInteger(c)||Math.abs(v*100-c)>0.00001||v<0)throw Error('Reconcile customer account before FIFO allocation.');return c;}
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=200;
export async function postFifoCollection(db:Pool,shopId:string,actor:string,input:any,queuePaymentEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;customerName:string;date:string;amount:number;method:string;balanceAfter:number})=>Promise<unknown>){
 const {requestId,customerId,accountId,method,amount,expected}=input||{};
 if(!validId(requestId)||!validId(customerId)||!validId(accountId)||!['Cash','Bank Transfer'].includes(method)||typeof amount!=='number'||!Number.isSafeInteger(cents(amount))||amount<=0||amount>9999999999.99||Math.abs(amount*100-cents(amount))>0.00001||!Array.isArray(expected)||!expected.length||expected.length>500||expected.some(x=>!validId(x?.id)||!['Sale','Historical'].includes(x.source)||typeof x.amount!=='number'||x.amount<=0||Math.abs(x.amount*100-cents(x.amount))>0.00001))throw Error('Invalid FIFO collection.');
 const canonical={customerId,accountId,method,amount,expected:expected.map(x=>({id:x.id,source:x.source,amount:x.amount}))};
 const c=await db.connect();
 try{await c.query('BEGIN');
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['fifo',shopId,requestId])]);
 const prior=(await c.query('SELECT actor,input,result FROM ars_fifo_collections WHERE shop_id=$1 AND request_id=$2',[shopId,requestId])).rows[0];
 if(prior){const eq=(await c.query('SELECT $1::jsonb=$2::jsonb AS same',[JSON.stringify(prior.input),JSON.stringify(canonical)])).rows[0].same;if(prior.actor!==actor||!eq)throw Error('FIFO request already used.');await c.query('COMMIT');return {...prior.result,replayed:true};}
 // Lock bills before the customer, matching single-bill collection and refund ordering.
 await c.query("SELECT id FROM sales_transactions WHERE shop_id=$1 AND customer_id=$2 AND payment_method='Credit Account' AND status='Completed' ORDER BY id FOR UPDATE",[shopId,customerId]);
 await c.query('SELECT id FROM ars_historical_receivable_activations WHERE shop_id=$1 AND customer_id=$2 ORDER BY id FOR UPDATE',[shopId,customerId]);
 const customer=(await c.query('SELECT name,credit_balance FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
 if(!customer)throw Error('Customer not found.');
 if((await c.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND status IN ('Received','Deposited') LIMIT 1",[shopId,customerId])).rowCount)throw Error('Resolve pending customer cheques before FIFO allocation.');
 if((await c.query('SELECT 1 FROM customer_credit_payments p WHERE shop_id=$1 AND customer_id=$2 AND invoice_id IS NULL AND NOT EXISTS(SELECT 1 FROM ars_historical_receivable_payments h WHERE h.shop_id=p.shop_id AND h.payment_id=p.id) LIMIT 1',[shopId,customerId])).rowCount)throw Error('Reconcile customer account before FIFO allocation.');
 const rows=(await c.query(`SELECT 'Sale' AS source,t.id,t.invoice_number,(t.date AT TIME ZONE 'Asia/Colombo')::date::text AS day,t.total,COALESCE(p.paid,0) AS paid,0 AS previously_paid,COALESCE(r.reduction,0) AS return_reduction,r.last_return_day
 FROM sales_transactions t LEFT JOIN LATERAL(SELECT SUM(amount) AS paid FROM customer_credit_payments WHERE shop_id=t.shop_id AND customer_id=t.customer_id AND invoice_id=t.id)p ON TRUE
 LEFT JOIN LATERAL(SELECT SUM(receivable_reduction) AS reduction,MAX(return_date)::text AS last_return_day FROM ars_gl_sales_returns WHERE shop_id=t.shop_id AND customer_id=t.customer_id AND invoice_id=t.id)r ON TRUE
 WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.payment_method='Credit Account' AND t.status='Completed'
 UNION ALL
 SELECT 'Historical',a.id,d.bill_number,d.bill_date::text,d.original_amount,COALESCE(p.paid,0),d.previously_paid,0,NULL::text
 FROM ars_historical_receivable_activations a JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id
 LEFT JOIN LATERAL(SELECT SUM(cp.amount) AS paid FROM ars_historical_receivable_payments h JOIN customer_credit_payments cp ON cp.shop_id=h.shop_id AND cp.id=h.payment_id WHERE h.shop_id=a.shop_id AND h.bill_id=a.id)p ON TRUE
 WHERE a.shop_id=$1 AND a.customer_id=$2`,[shopId,customerId])).rows.map(x=>({...x,remaining:invoiceReceivableCents(storedCents(x.total),storedCents(x.paid)+storedCents(x.previously_paid),storedCents(x.return_reduction))}));
 const day=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 // Check all completed bills, including zero balances, before trusting the account total.
 for(const row of rows){
  if(row.day>day)throw Error('Collection date precedes a recorded bill.');
  if(row.source==='Sale'&&await readInvoiceReturnReduction(c,shopId,customerId,row.id,day)!==storedCents(row.return_reduction))throw Error('Sales return history requires reconciliation before FIFO allocation.');
 }
 const aggregate=rows.reduce((n,x)=>n+BigInt(x.remaining),0n);
 if(rows.some(x=>x.remaining<0)||aggregate!==BigInt(storedCents(customer.credit_balance)))throw Error('Reconcile customer account before FIFO allocation.');
 let remaining=cents(amount);if(remaining>cents(customer.credit_balance))throw Error('FIFO amount exceeds outstanding.');
 const plan=[];for(const row of rows.filter(x=>x.remaining>0).sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id))){if(!remaining)break;const paid=Math.min(remaining,row.remaining);plan.push({row,paid});remaining-=paid;}
 if(remaining||plan.length!==canonical.expected.length||plan.some((x,i)=>x.row.id!==canonical.expected[i].id||x.row.source!==canonical.expected[i].source||x.paid!==cents(canonical.expected[i].amount)))throw Error('FIFO allocation changed. Refresh balances and review again.');
 const account=(await c.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active FOR UPDATE',[shopId,accountId])).rows[0];
 if(!account||account.kind!==(method==='Cash'?'Office Cash':'Bank'))throw Error('Select an active matching receiving account.');
 if(plan.some(({row})=>row.last_return_day&&row.last_return_day>day))throw Error('Collection date precedes a posted sales return.');
 const receipts=[];
 for(const [i,{row,paid}] of plan.entries()){
 const id='fifo-'+createHash('sha256').update(JSON.stringify([shopId,requestId,i])).digest('hex');
 const receipt={invoiceNumber:row.invoice_number,invoiceTotal:Number(row.total),previousPayments:(cents(row.paid)+cents(row.previously_paid))/100,...(cents(row.return_reduction)?{returnReduction:cents(row.return_reduction)/100}:{}),balanceAfter:(row.remaining-paid)/100};
 await c.query('INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method,note,created_by,invoice_id,receipt_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)',[id,shopId,customerId,customer.name,paid/100,day,method,'FIFO collection '+requestId,actor,row.source==='Sale'?row.id:null,JSON.stringify(receipt)]);
 if(row.source==='Historical')await c.query('INSERT INTO ars_historical_receivable_payments(shop_id,bill_id,payment_id) VALUES($1,$2,$3)',[shopId,row.id,id]);
 else await c.query('UPDATE sales_transactions SET payment_status=$1 WHERE shop_id=$2 AND id=$3',[row.remaining===paid?'PAID':'PARTIALLY PAID',shopId,row.id]);
 await c.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,$4,'Customer Collection',$5,$6,$7,$8)",['collection-'+id,shopId,accountId,paid/100,id,actor,day,'FIFO collection '+requestId]);
 await postFinancialJournal(c,shopId,id,'CustomerCollection');
 receipts.push({id,amount:paid/100,...receipt});
 }
 await c.query('UPDATE customers SET credit_balance=credit_balance-$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[amount,shopId,customerId]);
 const result={receipts,total:amount,balanceAfter:(cents(customer.credit_balance)-cents(amount))/100,day};
 await c.query('INSERT INTO ars_fifo_collections(shop_id,request_id,actor,input,result) VALUES($1,$2,$3,$4::jsonb,$5::jsonb)',[shopId,requestId,actor,JSON.stringify(canonical),JSON.stringify(result)]);
 // One notification for the entire collection, not one per allocated bill.
 if(customerEmailHeldStaging())await holdCustomerFifoEmail(c,{shopId,customerId,requestId});
 if(customerEmailHeldStaging()&&result.balanceAfter===0)await holdSettledCollection(c,{shopId,customerId,collectionId:requestId,sourceKind:'fifo',previousBalance:Number(customer.credit_balance),collectedAmount:amount,afterBalance:result.balanceAfter},receivableAging);
 if(queuePaymentEmail)await queuePaymentEmail(c,{kind:'customer-payment',id:'fifo-batch-'+createHash('sha256').update(JSON.stringify([shopId,requestId])).digest('hex'),shopId,reference:requestId,customerName:customer.name,date:day,amount,method,balanceAfter:result.balanceAfter});
 await c.query('COMMIT');return {...result,replayed:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
