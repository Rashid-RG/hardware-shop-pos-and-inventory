// A recorded return is not a confirmation of payment to the customer.
export const returnEmailKinds=Object.freeze(['invoice-cancellation','partial-return']);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=160&&!/[\u0000-\u001f\u007f]/.test(v);
const cents=v=>{if(v==null||v===''||!['string','number'].includes(typeof v))throw Error('Return amount requires review.');const n=Number(v),c=Math.round(n*100);if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>0.00001||c<0||n>9999999999.99)throw Error('Return amount requires review.');return c;};
export async function readCustomerReturnEmailSource(c,j){
 if(!returnEmailKinds.includes(j.kind))throw Error('Unknown return notice.');
 const partial=j.kind==='partial-return';
 const args=[j.shop_id,j.customer_id,j.source_id];
 const sql=partial?`SELECT r.id,r.shop_id,r.customer_id,t.invoice_number,t.customer_name,r.return_date::text AS day,r.net_revenue,r.tax,r.receivable_reduction,r.customer_credit,t.total AS invoice_total,
 (SELECT COUNT(*) FROM ars_gl_sales_return_lines l WHERE l.shop_id=r.shop_id AND l.return_id=r.id) AS line_count,
 (SELECT COALESCE(SUM(l.net_revenue),0) FROM ars_gl_sales_return_lines l WHERE l.shop_id=r.shop_id AND l.return_id=r.id) AS line_revenue,
 (SELECT COALESCE(SUM(l.tax),0) FROM ars_gl_sales_return_lines l WHERE l.shop_id=r.shop_id AND l.return_id=r.id) AS line_tax,
 (SELECT COALESCE(SUM(x.net_revenue+x.tax),0) FROM ars_gl_sales_returns x WHERE x.shop_id=r.shop_id AND x.invoice_id=r.invoice_id) AS all_returns,
 (SELECT COALESCE(SUM(l.debit),0)=COALESCE(SUM(l.credit),0) AND COALESCE(SUM(l.debit),0)>0 FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id) AND
 (SELECT COALESCE(SUM(l.credit-l.debit),0) FROM ars_gl_lines l JOIN ars_gl_account_mappings m ON m.shop_id=l.shop_id AND m.account_code=l.account_code AND m.mapping_kind='receivables' AND m.source_id='control' WHERE l.shop_id=g.shop_id AND l.journal_id=g.id)=r.receivable_reduction AS evidence_ok
 FROM ars_gl_sales_returns r JOIN sales_transactions t ON t.shop_id=r.shop_id AND t.id=r.invoice_id AND t.customer_id=r.customer_id AND t.status='Completed'
 JOIN ars_gl_journals g ON g.shop_id=r.shop_id AND g.id=r.journal_id AND g.source_kind='SalesReturn' AND g.source_id=r.id AND g.posting_date=r.return_date
 JOIN ars_gl_journals orig ON orig.shop_id=r.shop_id AND orig.id=r.original_journal_id AND orig.source_kind='Sale' AND orig.source_id=t.id
 WHERE r.shop_id=$1 AND r.customer_id=$2 AND r.id=$3 AND r.return_date<=(NOW() AT TIME ZONE 'Asia/Colombo')::date AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=g.shop_id AND v.source_kind='Reversal' AND v.source_id IN (g.id,orig.id))`:
 `SELECT t.id,t.shop_id,t.customer_id,t.invoice_number,t.customer_name,(t.refunded_at AT TIME ZONE 'Asia/Colombo')::date::text AS day,t.total AS invoice_total,
 EXISTS(SELECT 1 FROM ars_gl_lines l WHERE l.shop_id=g.shop_id AND l.journal_id=g.id) AND
 NOT EXISTS(SELECT account_code,SUM(debit),SUM(credit) FROM ars_gl_lines WHERE shop_id=g.shop_id AND journal_id=g.id GROUP BY account_code EXCEPT SELECT account_code,SUM(credit),SUM(debit) FROM ars_gl_lines WHERE shop_id=v.shop_id AND journal_id=v.id GROUP BY account_code) AND
 NOT EXISTS(SELECT account_code,SUM(debit),SUM(credit) FROM ars_gl_lines WHERE shop_id=v.shop_id AND journal_id=v.id GROUP BY account_code EXCEPT SELECT account_code,SUM(credit),SUM(debit) FROM ars_gl_lines WHERE shop_id=g.shop_id AND journal_id=g.id GROUP BY account_code) AS evidence_ok
 FROM sales_transactions t JOIN ars_gl_journals g ON g.shop_id=t.shop_id AND g.source_kind='Sale' AND g.source_id=t.id JOIN ars_gl_journals v ON v.shop_id=g.shop_id AND v.source_kind='Reversal' AND v.source_id=g.id AND v.id='refund:'||t.id AND v.posting_date=(t.refunded_at AT TIME ZONE 'Asia/Colombo')::date
 WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.id=$3 AND t.status='Refunded' AND t.refunded_at IS NOT NULL AND (t.refunded_at AT TIME ZONE 'Asia/Colombo')::date<=(NOW() AT TIME ZONE 'Asia/Colombo')::date
 AND NOT EXISTS(SELECT 1 FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id)
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals x WHERE x.shop_id=v.shop_id AND x.source_kind='Reversal' AND (x.source_id=v.id OR (x.source_id=g.id AND x.id<>v.id)))`;
 const rows=(await c.query(sql,args)).rows,r=rows.length===1?rows[0]:null;
 if(!r||r.id!==j.source_id||r.shop_id!==j.shop_id||r.customer_id!==j.customer_id||r.evidence_ok!==true||!text(r.customer_name)||!text(r.invoice_number)||!day(r.day)||cents(r.invoice_total)<=0)throw Error('Return source requires reconciliation.');
 let amount=cents(r.invoice_total),receivableReduction;
 if(partial){
  const revenue=cents(r.net_revenue),tax=cents(r.tax),reduction=cents(r.receivable_reduction);
  amount=revenue+tax;
  if(!Number.isSafeInteger(amount)||amount<=0||amount>cents(r.invoice_total)||cents(r.customer_credit)!==0||reduction!==amount||!Number.isSafeInteger(Number(r.line_count))||Number(r.line_count)<1||cents(r.line_revenue)!==revenue||cents(r.line_tax)!==tax||cents(r.all_returns)<amount||cents(r.all_returns)>cents(r.invoice_total))throw Error('Return values require reconciliation.');
  receivableReduction=reduction/100;
 }
 return {eventId:j.source_id,kind:j.kind,customerName:r.customer_name,invoiceNumber:r.invoice_number,date:r.day,amount:amount/100,...(partial?{receivableReduction}:{})};
}
