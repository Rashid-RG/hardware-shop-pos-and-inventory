import {createHash} from 'node:crypto';
import {cleanSettledAging,settledTransition} from './customerSettledEmail.mjs';
import {clearedCustomerChequeEvidence} from './clearedCustomerChequeEvidence.mjs';
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const cents=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0?Math.round(n*100):null;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
// Deliberately require current zero balance, same-day settlement and posted
// collection evidence. Historical/pre-cutover exceptions remain held.
export async function readCustomerSettlementEmailSource(c,j,readAging){
 if(j.kind!=='settled-account'||typeof readAging!=='function')throw Error('Trusted settlement aging required.');
 const rows=(await c.query("SELECT e.source_id,e.source_kind,e.collection_id,e.previous_balance,e.collected_amount,e.settled_day::text AS day,u.name,u.credit_balance FROM ars_customer_settlement_email_evidence e JOIN customers u ON u.shop_id=e.shop_id AND u.id=e.customer_id WHERE e.shop_id=$1 AND e.customer_id=$2 AND e.source_id=$3 AND u.created_at=$4::timestamptz AND u.email=$5",[j.shop_id,j.customer_id,j.source_id,j.incarnation,j.recipient])).rows;
 const r=rows.length===1?rows[0]:null,amount=Number(r?.collected_amount);
 if(!r||r.source_id!==j.source_id||!['payment','fifo'].includes(r.source_kind)||typeof r.collection_id!=='string'||!r.collection_id||hash(['ARS settled collection v1',j.shop_id,r.source_kind,r.collection_id])!==j.source_id||typeof r.name!=='string'||!r.name.trim()||r.name.length>160||r.credit_balance==null||Number(r.credit_balance)!==0||!day(r.day)||!settledTransition({previousBalance:Number(r.previous_balance),collectedAmount:amount,afterBalance:0}))throw Error('Settlement evidence requires review.');
 const aging=await readAging(c,j.shop_id);
 if(!cleanSettledAging(aging,j.customer_id)||aging.asOf!==r.day)throw Error('Settlement no longer current.');
 let expected;
 if(r.source_kind==='fifo'){
  const f=(await c.query("SELECT input,result FROM ars_fifo_collections WHERE shop_id=$1 AND request_id=$2 AND input->>'customerId'=$3",[j.shop_id,r.collection_id,j.customer_id])).rows;
  const batch=f.length===1?f[0]:null, receipts=batch?.result?.receipts;
  if(!batch||!['Cash','Bank Transfer'].includes(batch.input?.method)||cents(batch.input.amount)!==cents(amount)||cents(batch.result?.total)!==cents(amount)||batch.result.balanceAfter!==0||batch.result.day!==r.day||!Array.isArray(receipts)||!receipts.length||receipts.length>500)throw Error('Settlement batch requires review.');
  expected=receipts.map((x,i)=>{
   if(x.id!=='fifo-'+hash([j.shop_id,r.collection_id,i])||cents(x.amount)===null||x.amount<=0||x.balanceAfter!==0)throw Error('Settlement allocation requires review.');
   return {id:x.id,amount:x.amount,method:batch.input.method};
  });
  if(expected.reduce((sum,x)=>sum+BigInt(cents(x.amount)),0n)!==BigInt(cents(amount)))throw Error('Settlement total requires review.');
 }else expected=[{id:r.collection_id,amount}];
 const payments=(await c.query(`SELECT p.id,p.amount,p.payment_method,p.date::text AS day,p.receipt_snapshot,
 (p.invoice_id IS NOT NULL AND EXISTS(SELECT 1 FROM sales_transactions t WHERE t.shop_id=p.shop_id AND t.customer_id=p.customer_id AND t.id=p.invoice_id AND t.status='Completed') OR p.invoice_id IS NULL AND EXISTS(SELECT 1 FROM ars_historical_receivable_payments h JOIN ars_historical_receivable_activations a ON a.shop_id=h.shop_id AND a.id=h.bill_id WHERE h.shop_id=p.shop_id AND h.payment_id=p.id AND a.customer_id=p.customer_id)) AS allocated,
 (SELECT COUNT(*) FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection')=1 AND EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount AND m.effective_date=p.date) AND NOT EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Invoice Refund') AS collected,
 (SELECT COUNT(*) FROM ars_gl_journals g WHERE g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id)=1 AND EXISTS(SELECT 1 FROM ars_gl_journals g WHERE g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id AND g.posting_date=p.date AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=g.shop_id AND v.source_kind='Reversal' AND v.source_id=g.id) AND (SELECT COALESCE(SUM(l.debit),0) FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=p.amount AND (SELECT COALESCE(SUM(l.credit),0) FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=p.amount) AS posted,
 (p.payment_method<>'Cheque' OR EXISTS(SELECT 1 FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.customer_id=p.customer_id AND q.payment_id=p.id AND (${clearedCustomerChequeEvidence}))) AS cleared
 FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.id=ANY($3::text[])`,[j.shop_id,j.customer_id,expected.map(x=>x.id)])).rows;
 if(payments.length!==expected.length||expected.some(x=>{
  const matches=payments.filter(p=>p.id===x.id),p=matches[0];
  return matches.length!==1||cents(Number(p.amount))!==cents(x.amount)||p.day!==r.day||!['Cash','Bank Transfer','Cheque'].includes(p.payment_method)||(x.method&&p.payment_method!==x.method)||p.allocated!==true||p.collected!==true||p.posted!==true||p.cleared!==true||!p.receipt_snapshot||p.receipt_snapshot.balanceAfter!==0;
 }))throw Error('Settlement payment requires reconciliation.');
 return {eventId:j.source_id,customerName:r.name,day:r.day,collectedAmount:amount};
}
