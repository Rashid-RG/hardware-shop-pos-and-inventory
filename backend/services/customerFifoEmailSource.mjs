import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const text=(v,max=160)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const cents=v=>{if(v==null||v===''||!['number','string'].includes(typeof v))throw Error('FIFO receipt amount requires review.');const n=Number(v),x=Math.round(n*100);if(!Number.isSafeInteger(x)||Math.abs(n*100-x)>0.00001||x<0||n>9999999999.99)throw Error('FIFO receipt amount requires review.');return x;};
const fail=()=>{throw Error('FIFO collection receipt requires reconciliation.');};
export async function readCustomerFifoEmailSource(c,j){
 if(j.kind!=='fifo-receipt'||!text(j.source_id,128))fail();
 const batches=(await c.query("SELECT f.request_id,f.input,f.result,u.name AS customer_name,(NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS today FROM ars_fifo_collections f JOIN customers u ON u.shop_id=f.shop_id AND u.id=f.input->>'customerId' WHERE f.shop_id=$1 AND f.request_id=$2 AND u.id=$3",[j.shop_id,j.source_id,j.customer_id])).rows;
 const b=batches.length===1?batches[0]:null,i=b?.input,r=b?.result;
 if(!b||b.request_id!==j.source_id||i?.customerId!==j.customer_id||!text(b.customer_name)||!text(i.accountId,200)||!['Cash','Bank Transfer'].includes(i.method)||!day(r?.day)||!day(b.today)||r.day>b.today||!Array.isArray(i.expected)||!Array.isArray(r.receipts)||!r.receipts.length||r.receipts.length>500||r.receipts.length!==i.expected.length||cents(i.amount)!==cents(r.total)||cents(r.total)<=0)fail();
 const seen=new Set();let sale=0n,historical=0n;
 const allocations=r.receipts.map((x,n)=>{
  const e=i.expected[n],key=JSON.stringify([e?.source,e?.id]);
  if(!e||!['Sale','Historical'].includes(e.source)||!text(e.id,200)||seen.has(key)||x.id!=='fifo-'+hash([j.shop_id,j.source_id,n])||!text(x.invoiceNumber,100)||cents(x.amount)<=0||cents(e.amount)!==cents(x.amount)||cents(x.invoiceTotal)-cents(x.previousPayments)-cents(x.returnReduction??0)-cents(x.amount)!==cents(x.balanceAfter))fail();
  seen.add(key);if(e.source==='Historical'){if(cents(x.returnReduction??0)!==0)fail();historical+=BigInt(cents(x.amount));}else sale+=BigInt(cents(x.amount));
  return {id:x.id,billId:e.id,source:e.source,invoiceNumber:x.invoiceNumber,amount:x.amount,invoiceTotal:x.invoiceTotal,previousPayments:x.previousPayments,returnReduction:x.returnReduction??0,balanceAfter:x.balanceAfter};
 });
 if(sale+historical!==BigInt(cents(r.total))||cents(r.balanceAfter)<cents(allocations.at(-1).balanceAfter)||allocations.slice(0,-1).some(x=>cents(x.balanceAfter)!==0))fail();
 const payments=(await c.query(`SELECT p.id,p.amount,p.payment_method,p.date::text AS day,p.receipt_snapshot,p.invoice_id,t.invoice_number,t.total AS invoice_total,t.status,t.payment_method AS invoice_method,
 h.bill_id,d.bill_number,d.original_amount,
 (SELECT COUNT(*) FROM ars_historical_receivable_payments hh WHERE hh.shop_id=p.shop_id AND hh.payment_id=p.id) AS historical_count,
 (SELECT COUNT(*) FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection')=1 AND EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount AND m.effective_date=p.date AND m.account_id=$4) AND NOT EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Invoice Refund') AS collected,
 (SELECT COUNT(*) FROM ars_gl_journals g WHERE g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id)=1 AND EXISTS(SELECT 1 FROM ars_gl_journals g WHERE g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id AND g.posting_date=p.date AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=g.shop_id AND v.source_kind='Reversal' AND v.source_id=g.id) AND (SELECT COALESCE(SUM(l.debit),0) FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=p.amount AND (SELECT COALESCE(SUM(l.credit),0) FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=p.amount AND (SELECT COALESCE(SUM(l.debit-l.credit),0) FROM ars_gl_lines l JOIN ars_gl_account_mappings a ON a.shop_id=l.shop_id AND a.account_code=l.account_code AND a.mapping_kind='financialAccount' AND a.source_id=$4 WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=p.amount AND (SELECT COALESCE(SUM(l.credit-l.debit),0) FROM ars_gl_lines l JOIN ars_gl_account_mappings a ON a.shop_id=l.shop_id AND a.account_code=l.account_code AND a.mapping_kind='receivables' AND a.source_id='control' WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=p.amount) AS posted
 FROM customer_credit_payments p LEFT JOIN sales_transactions t ON t.shop_id=p.shop_id AND t.id=p.invoice_id AND t.customer_id=p.customer_id LEFT JOIN ars_historical_receivable_payments h ON h.shop_id=p.shop_id AND h.payment_id=p.id LEFT JOIN ars_historical_receivable_activations a ON a.shop_id=h.shop_id AND a.id=h.bill_id AND a.customer_id=p.customer_id LEFT JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.id=ANY($3::text[])`,[j.shop_id,j.customer_id,allocations.map(x=>x.id),i.accountId])).rows;
 if(payments.length!==allocations.length)fail();
 for(const a of allocations){
  const matches=payments.filter(p=>p.id===a.id),p=matches[0],s=p?.receipt_snapshot;
  if(matches.length!==1||p.day!==r.day||p.payment_method!==i.method||cents(p.amount)!==cents(a.amount)||p.collected!==true||p.posted!==true||!s||s.invoiceNumber!==a.invoiceNumber||['invoiceTotal','previousPayments','balanceAfter'].some(k=>cents(s[k])!==cents(a[k]))||cents(s.returnReduction??0)!==cents(a.returnReduction))fail();
  if(a.source==='Sale'?(p.invoice_id!==a.billId||Number(p.historical_count)!==0||p.status!=='Completed'||p.invoice_method!=='Credit Account'||p.invoice_number!==a.invoiceNumber||cents(p.invoice_total)!==cents(a.invoiceTotal)):(p.invoice_id!==null||Number(p.historical_count)!==1||p.bill_id!==a.billId||p.bill_number!==a.invoiceNumber||cents(p.original_amount)!==cents(a.invoiceTotal)))fail();
 }
 return {reference:j.source_id,customerName:b.customer_name,date:r.day,amount:cents(r.total)/100,method:i.method,balanceAfter:cents(r.balanceAfter)/100,billCount:allocations.length,saleAmount:Number(sale)/100,historicalAmount:Number(historical)/100,allocations};
}
