import type {Pool,PoolClient} from 'pg';
import type {Customer,SalesTransaction,CustomerCreditPayment} from '../src/types';
import type {CustomerReturnHistory} from '../src/utils/customerReturnHistory';
import {buildCustomerLedger} from '../src/utils/customerLedger';
import {reportDay} from '../src/utils/reporting';
import {receivableAging} from './receivableAging';
import {clearedCustomerChequeEvidence} from './services/clearedCustomerChequeEvidence.mjs';
import {previousCustomerStatementMonth,reconcileCustomerStatement} from './services/customerEmailStatements.mjs';
import {validNotificationEmail,customerMonthlyStatementEmail} from './services/businessEmail.mjs';
import {buildCustomerMonthlyStatementReport,customerPdfAttachment} from './services/customerEmailDocuments.mjs';
import {renderBusinessReportPdf} from '../src/utils/businessReportPdf';

// Internal held rehearsal. Reuse the existing account ledger, with strict
// financial evidence and a repeatable-read snapshot. Never send or render here.
export async function readMonthlyCustomerStatement(c:PoolClient,shopId:string,customerId:string,asOf:string){
 const customer=(await c.query('SELECT id,name,credit_balance FROM customers WHERE shop_id=$1 AND id=$2',[shopId,customerId])).rows[0];
 if(!customer)throw Error('Customer not found.');
 const aging=await receivableAging(c,shopId);
 if(aging.asOf!==asOf)throw Error('Statement date changed.');
 const account=aging.customers.find((x:any)=>x.id===customerId);
 if((account&&(account.requires_review||account.pending_cheques!==0||account.unallocated_payments!==0||account.difference!==0))||(!account&&Number(customer.credit_balance)!==0))throw Error('Statement account requires reconciliation.');
 const [invoices,payments,openings,history]=await Promise.all([
 c.query("SELECT id,invoice_number,date,status,refunded_at,total,wholesale_meta FROM sales_transactions WHERE shop_id=$1 AND customer_id=$2 AND payment_method='Credit Account'",[shopId,customerId]),
 c.query(`SELECT p.id,p.invoice_id,p.amount,p.date::text AS day,p.payment_method,p.receipt_snapshot,
 EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount) AS recorded,
 (p.invoice_id IS NOT NULL AND EXISTS(SELECT 1 FROM sales_transactions t WHERE t.shop_id=p.shop_id AND t.id=p.invoice_id AND t.customer_id=p.customer_id AND t.payment_method='Credit Account') OR EXISTS(SELECT 1 FROM ars_historical_receivable_payments h JOIN ars_historical_receivable_activations a ON a.shop_id=h.shop_id AND a.id=h.bill_id AND a.customer_id=p.customer_id WHERE h.shop_id=p.shop_id AND h.payment_id=p.id)) AS allocated,
 (p.payment_method<>'Cheque' OR (SELECT COUNT(*) FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.customer_id=p.customer_id AND q.payment_id=p.id AND q.amount=p.amount AND (${clearedCustomerChequeEvidence}))=1) AS cleared
 FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2`,[shopId,customerId]),
 c.query(`SELECT a.id,d.bill_number,(a.activated_at AT TIME ZONE 'Asia/Colombo')::date::text AS day,a.opening_amount FROM ars_historical_receivable_activations a JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id WHERE a.shop_id=$1 AND a.customer_id=$2`,[shopId,customerId]),
 c.query(`SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.id,'shopId',r.shop_id,'customerId',r.customer_id,'invoiceId',r.invoice_id,'date',r.return_date::text,'reason','Sales return','receivableReduction',r.receivable_reduction,'total',r.net_revenue+r.tax,'customerCredit',r.customer_credit)) FROM ars_gl_sales_returns r JOIN ars_gl_journals j ON j.shop_id=r.shop_id AND j.id=r.journal_id AND j.source_kind='SalesReturn' AND j.source_id=r.id AND j.posting_date=r.return_date JOIN sales_transactions t ON t.shop_id=r.shop_id AND t.id=r.invoice_id AND t.customer_id=r.customer_id AND t.status='Completed' AND t.payment_method='Credit Account' WHERE r.shop_id=$1 AND r.customer_id=$2 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=r.shop_id AND v.source_kind='Reversal' AND v.source_id IN (r.journal_id,r.original_journal_id))),'[]'::jsonb) AS returns,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.id,'shopId',p.shop_id,'customerId',p.customer_id,'invoiceId',p.invoice_id,'paymentId',p.id,'date',m.effective_date::text,'amount',-m.amount)) FROM ars_financial_movements m JOIN customer_credit_payments p ON p.shop_id=m.shop_id AND p.id=m.source_id WHERE m.shop_id=$1 AND p.customer_id=$2 AND m.movement_kind='Invoice Refund'),'[]'::jsonb) AS refunds,
 (SELECT COUNT(*)::int FROM ars_gl_sales_returns WHERE shop_id=$1 AND customer_id=$2) AS return_count`,[shopId,customerId])
 ]);
 if(invoices.rows.some(x=>!['Completed','Refunded'].includes(x.status))||payments.rows.some(x=>!x.recorded||!x.allocated||!x.cleared||!['Cash','Bank Transfer','Cheque'].includes(x.payment_method)))throw Error('Statement payment history requires reconciliation.');
 const h=history.rows[0];
 if(!h||h.returns.length!==h.return_count||h.returns.some((x:any)=>x.customerCredit!==0||x.receivableReduction!==x.total||x.total<=0)||new Set(h.refunds.map((x:any)=>x.paymentId)).size!==h.refunds.length||h.refunds.some((x:any)=>!payments.rows.some(p=>p.id===x.paymentId&&p.invoice_id===x.invoiceId&&Number(p.amount)===x.amount)))throw Error('Statement return history requires reconciliation.');
 const ledger=buildCustomerLedger(
 {id:customerId,shopId,creditBalance:Number(customer.credit_balance)} as Customer,
 invoices.rows.map(x=>({id:x.id,shopId,customerId,invoiceNumber:x.invoice_number,date:reportDay(x.date),status:x.status,refundedAt:x.refunded_at?reportDay(x.refunded_at):undefined,total:Number(x.total),paymentMethod:'Credit Account',wholesaleMeta:x.wholesale_meta}) as SalesTransaction),
 payments.rows.map(x=>({id:x.id,shopId,customerId,invoiceId:x.invoice_id,date:x.day,amount:Number(x.amount),paymentMethod:x.payment_method,receiptSnapshot:x.receipt_snapshot}) as CustomerCreditPayment),
 openings.rows.map(x=>({id:x.id,shopId,customerId,billNumber:x.bill_number,activationDay:x.day,openingAmount:Number(x.opening_amount)})),
 {shopId,returns:h.returns,refunds:h.refunds} as CustomerReturnHistory
 );
 return reconcileCustomerStatement({...ledger,entries:ledger.entries.map(e=>({...e,day:reportDay(e.date)}))},asOf,previousCustomerStatementMonth(asOf));
}
export async function prepareHeldMonthlyCustomerStatement(db:Pool,shopId:string,customerId:string,allowed:()=>boolean=()=>true){
 if(!allowed())return false;
 const c=await db.connect();try{
 await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
 const asOf=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 const p=(await c.query(`SELECT p.email,p.revision,p.customer_created_at::text AS incarnation FROM ars_customer_email_preferences p JOIN customers u ON u.shop_id=p.shop_id AND u.id=p.customer_id AND u.email=p.email AND u.created_at=p.customer_created_at
 JOIN ars_customer_email_verification v ON v.shop_id=p.shop_id AND v.customer_id=p.customer_id AND v.email=p.email AND v.customer_created_at=p.customer_created_at AND v.preference_revision=p.revision AND v.verified_at IS NOT NULL
 WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.enabled AND p.kinds ? 'monthly-statement' FOR SHARE OF p,u,v`,[shopId,customerId])).rows[0];
 if(!p||customerId==='cust-walkin'||!validNotificationEmail(p.email)||/[\x00-\x1f\x7f]/.test(p.email)){await c.query('COMMIT');return false;}
 const statement=await readMonthlyCustomerStatement(c,shopId,customerId,asOf);
 if(!statement.entries.length&&!statement.opening&&!statement.closing){await c.query('COMMIT');return false;}
 if(!allowed())throw Error('Customer statement planning paused.');
 const result=await c.query(`INSERT INTO ars_customer_email_statements(shop_id,customer_id,customer_created_at,preference_revision,recipient,month)
 VALUES($1,$2,$3,$4,$5,$6::date) ON CONFLICT DO NOTHING RETURNING month`,[shopId,customerId,p.incarnation,p.revision,p.email,statement.from]);
 if(!allowed())throw Error('Customer statement planning paused.');
 await c.query('COMMIT');return result.rowCount===1;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

// Internal held document preparation. Current-month-only reconciliation and
// fresh consent check after rendering. No delivery or local verification change.
export async function prepareCustomerMonthlyStatementDocument(db:Pool,shop:{id:string;name:string;address?:string;phone?:string},customerId:string,logo:Buffer|null){
 if(!shop.id||!customerId||customerId==='cust-walkin')return null;
 const readBinding=async(c:Pool|PoolClient)=>(await c.query("SELECT o.recipient,o.preference_revision,o.customer_created_at::text AS incarnation,o.month::text AS month,u.name FROM ars_customer_email_statements o JOIN customers u ON u.shop_id=o.shop_id AND u.id=o.customer_id AND u.created_at=o.customer_created_at AND u.email=o.recipient JOIN ars_customer_email_preferences p ON p.shop_id=o.shop_id AND p.customer_id=o.customer_id AND p.customer_created_at=o.customer_created_at AND p.email=o.recipient AND p.revision=o.preference_revision AND p.enabled JOIN ars_customer_email_verification v ON v.shop_id=o.shop_id AND v.customer_id=o.customer_id AND v.customer_created_at=o.customer_created_at AND v.email=o.recipient AND v.preference_revision=o.preference_revision AND v.verified_at IS NOT NULL WHERE o.shop_id=$1 AND o.customer_id=$2 AND o.state='held' AND p.kinds ? 'monthly-statement' AND o.month=(date_trunc('month',NOW() AT TIME ZONE 'Asia/Colombo')-INTERVAL '1 month')::date",[shop.id,customerId])).rows[0];
 const c=await db.connect();let binding:any,statement:any;
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  binding=await readBinding(c);
  if(!binding||!validNotificationEmail(binding.recipient)){await c.query('COMMIT');return null;}
  const day=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
  statement=await readMonthlyCustomerStatement(c,shop.id,customerId,day);
  if(statement.from!==binding.month||(!statement.entries.length&&!statement.opening&&!statement.closing)){await c.query('COMMIT');return null;}
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 const report=buildCustomerMonthlyStatementReport(statement,binding.name);
 const attachment=customerPdfAttachment(await renderBusinessReportPdf(report,{name:shop.name,address:shop.address||'',phone:shop.phone||''},logo),report.filename);
 const current=await readBinding(db);
 if(!current||['recipient','preference_revision','incarnation','month','name'].some(k=>current[k]!==binding[k]))return null;
 return {job:{shopId:shop.id,customerId,kind:'monthly-statement',sourceId:statement.month,preferenceRevision:binding.preference_revision},recipient:binding.recipient,message:{...customerMonthlyStatementEmail({...statement,customerName:binding.name},shop.name),attachments:[attachment]},deliveryAvailable:false};
}
