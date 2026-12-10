// Recorded refund evidence only: this does not establish external bank settlement.
import {readCustomerReturnEmailSource} from './customerReturnEmailSource.mjs';
import {clearedCustomerChequeEvidence} from './clearedCustomerChequeEvidence.mjs';
const fail=()=>{throw Error('Refund payment requires reconciliation.');};
const cents=(v,signed=false)=>{if(v==null||v===''||!['number','string'].includes(typeof v))fail();const n=Number(v),x=Math.round(n*100);if(!Number.isSafeInteger(x)||Math.abs(n*100-x)>0.00001||(!signed&&x<0)||Math.abs(n)>9999999999.99)fail();return BigInt(x);};
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const methodKinds={'Cash':'Office Cash','Bank Transfer':'Bank','Cheque':'Bank'};

// This pure gate is shared by preparation and regression tests. An unpaid
// credit cancellation is not a refund, even if the invoice status is Refunded.
export function reconcileRefundPayments(invoice,notice,payments,movements){
 if(!invoice||invoice.id!==notice.eventId||!day(invoice.day)||!day(notice.date)||invoice.day>notice.date||cents(invoice.total)!==cents(notice.amount)||!Array.isArray(payments)||!Array.isArray(movements))fail();
 const total=cents(invoice.total),credit=invoice.method==='Credit Account';
 if(total<=0n||(!credit&&!['Cash','Bank Transfer'].includes(invoice.method)))fail();
 if(!credit&&payments.length)fail();
 if(credit&&!payments.length){if(movements.length)fail();return null;}
 const expected=credit?payments:[{id:invoice.id,method:invoice.method,amount:invoice.total,day:invoice.day,posted:true,cleared:true}];
 if(expected.length>500||new Set(expected.map(p=>p.id)).size!==expected.length||movements.length!==expected.length*2)fail();
 const sums={cash:0n,bank:0n,clearedCheque:0n};
 for(const p of expected){
  if(typeof p.id!=='string'||!p.id||!Object.hasOwn(methodKinds,p.method)||!day(p.day)||p.day<invoice.day||p.day>notice.date||p.posted!==true||(p.method==='Cheque'&&p.cleared!==true))fail();
  const amount=cents(p.amount);if(amount<=0n)fail();
  const incoming=movements.filter(m=>m.source_id===p.id&&m.movement_kind===(credit?'Customer Collection':'Invoice Payment'));
  const outgoing=movements.filter(m=>m.source_id===p.id&&m.movement_kind==='Invoice Refund');
  if(incoming.length!==1||outgoing.length!==1)fail();
  const a=incoming[0],b=outgoing[0];
  if(!a.account_id||a.account_id!==b.account_id||a.account_kind!==methodKinds[p.method]||b.account_kind!==a.account_kind||a.day!==p.day||b.day!==notice.date||cents(a.amount,true)!==amount||cents(b.amount,true)!==-amount||b.id!=='invoice-out-'+p.id||a.ledger_ok!==true||b.ledger_ok!==true||(p.method==='Cheque'&&p.deposit_account_id!==a.account_id))fail();
  const key=p.method==='Cash'?'cash':p.method==='Cheque'?'clearedCheque':'bank';sums[key]+=amount;
 }
 const refunded=sums.cash+sums.bank+sums.clearedCheque;
 if(refunded<=0n||refunded>total||(!credit&&refunded!==total))fail();
 return {eventId:notice.eventId,customerName:notice.customerName,invoiceNumber:notice.invoiceNumber,date:notice.date,invoiceTotal:Number(total)/100,refundAmount:Number(refunded)/100,debtCancelled:Number(total-refunded)/100,cashAmount:Number(sums.cash)/100,bankTransferAmount:Number(sums.bank)/100,clearedChequeAmount:Number(sums.clearedCheque)/100};
}

export async function readCustomerRefundEmailSource(c,j){
 if(j.kind!=='refund-payment')fail();
 const notice=await readCustomerReturnEmailSource(c,{...j,kind:'invoice-cancellation'});
 const args=[j.shop_id,j.customer_id,j.source_id];
 const rows=(await c.query("SELECT id,total,payment_method AS method,(date AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM sales_transactions WHERE shop_id=$1 AND customer_id=$2 AND id=$3 AND status='Refunded'",args)).rows;
 const invoice=rows.length===1?rows[0]:null;if(!invoice)fail();
 // A cancelled unpaid balance is only established by the original full
 // receivable debit and its exact reversal, not by the invoice total alone.
 if(invoice.method==='Credit Account'){
  const evidence=(await c.query(`SELECT g.id,
   (SELECT COALESCE(SUM(l.debit-l.credit),0) FROM ars_gl_lines l JOIN ars_gl_account_mappings m ON m.shop_id=l.shop_id AND m.account_code=l.account_code AND m.mapping_kind='receivables' AND m.source_id='control' JOIN ars_gl_accounts a ON a.shop_id=m.shop_id AND a.code=m.account_code AND a.kind='Asset' WHERE l.shop_id=g.shop_id AND l.journal_id=g.id) AS receivable,
   (SELECT COALESCE(SUM(l.debit),0)=COALESCE(SUM(l.credit),0) AND COALESCE(SUM(l.debit),0)>0 FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id) AS balanced
   FROM ars_gl_journals g WHERE g.shop_id=$1 AND g.source_kind='Sale' AND g.source_id=$2 AND g.posting_date=$3::date`,[j.shop_id,invoice.id,invoice.day])).rows;
  if(evidence.length!==1||evidence[0].balanced!==true||cents(evidence[0].receivable)!==cents(invoice.total))fail();
 }

 const payments=(await c.query(`SELECT p.id,p.amount,p.payment_method AS method,p.date::text AS day,
 (SELECT COUNT(*) FROM ars_gl_journals g WHERE g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id)=1 AND
 EXISTS(SELECT 1 FROM ars_gl_journals g WHERE g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id AND g.posting_date=p.date) AS posted,
 (p.payment_method<>'Cheque' OR (SELECT COUNT(*) FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.customer_id=p.customer_id AND q.invoice_id=p.invoice_id AND q.payment_id=p.id AND (${clearedCustomerChequeEvidence}))=1) AS cleared,
 (SELECT q.deposit_account_id FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.payment_id=p.id AND q.status='Cleared' LIMIT 1) AS deposit_account_id
 FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.invoice_id=$3 ORDER BY p.id`,args)).rows;
 // Reject orphan, cross-customer or unallocated collection evidence rather
 // than accidentally claim that the entire balance was cancelled or refunded.
 const extra=(await c.query("SELECT 1 FROM customer_credit_payments p WHERE p.shop_id=$1 AND (p.invoice_id=$3 AND p.customer_id<>$2 OR p.customer_id=$2 AND p.invoice_id IS NULL) LIMIT 1",args)).rows;
 if(extra.length)fail();
 const credit=invoice.method==='Credit Account',ids=[invoice.id,...payments.map(p=>p.id)];
 const movements=(await c.query(`SELECT m.id,m.source_id,m.movement_kind,m.account_id,m.amount,m.effective_date::text AS day,a.kind AS account_kind,
 EXISTS(SELECT 1 FROM ars_gl_journals g JOIN ars_gl_journals v ON v.shop_id=g.shop_id AND v.source_kind='Reversal' AND v.source_id=g.id AND v.id=CASE WHEN g.source_kind='Sale' THEN 'refund:'||g.source_id ELSE 'refund-collection:'||g.source_id END AND v.posting_date=$3::date
 WHERE g.shop_id=m.shop_id AND g.source_id=m.source_id AND g.source_kind=CASE WHEN $4::boolean THEN 'CustomerCollection' ELSE 'Sale' END
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals x WHERE x.shop_id=g.shop_id AND x.source_kind='Reversal' AND (x.source_id=v.id OR (x.source_id=g.id AND x.id<>v.id)))
 AND NOT EXISTS(SELECT account_code,SUM(debit),SUM(credit) FROM ars_gl_lines WHERE shop_id=g.shop_id AND journal_id=g.id GROUP BY account_code EXCEPT SELECT account_code,SUM(credit),SUM(debit) FROM ars_gl_lines WHERE shop_id=v.shop_id AND journal_id=v.id GROUP BY account_code)
 AND NOT EXISTS(SELECT account_code,SUM(debit),SUM(credit) FROM ars_gl_lines WHERE shop_id=v.shop_id AND journal_id=v.id GROUP BY account_code EXCEPT SELECT account_code,SUM(credit),SUM(debit) FROM ars_gl_lines WHERE shop_id=g.shop_id AND journal_id=g.id GROUP BY account_code)
 AND (SELECT COALESCE(SUM(l.debit-l.credit),0) FROM ars_gl_lines l JOIN ars_gl_account_mappings k ON k.shop_id=l.shop_id AND k.account_code=l.account_code AND k.mapping_kind='financialAccount' AND k.source_id=m.account_id WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=ABS(m.amount)
 AND (NOT $4::boolean OR (SELECT COALESCE(SUM(l.credit-l.debit),0) FROM ars_gl_lines l JOIN ars_gl_account_mappings k ON k.shop_id=l.shop_id AND k.account_code=l.account_code AND k.mapping_kind='receivables' AND k.source_id='control' WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=ABS(m.amount))) AS ledger_ok
 FROM ars_financial_movements m JOIN ars_financial_accounts a ON a.shop_id=m.shop_id AND a.id=m.account_id WHERE m.shop_id=$1 AND m.source_id=ANY($2::text[]) AND m.movement_kind IN ('Invoice Payment','Customer Collection','Invoice Refund')`,[j.shop_id,ids,notice.date,credit])).rows;
 return reconcileRefundPayments(invoice,notice,payments,movements);
}
