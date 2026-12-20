// Held-job message preparation only. No provider calls or queue state changes.
// The transport must independently authorize the recipient and source again.
import {createHash} from 'node:crypto';
import {reconcileCustomerDocumentTotals} from './customerDocumentMath.mjs';
import {validNotificationEmail,invoiceEmail,customerPaymentReceiptEmail,customerRegistrationConfirmationEmail,customerQuotationEmail,customerChequeStatusEmail,customerOutstandingReminderEmail,customerMonthlyStatementEmail,customerSettledAccountEmail,customerSalesReturnEmail,customerFifoReceiptEmail,customerRefundPaymentEmail} from './businessEmail.mjs';
import {buildCustomerQuotationReport,buildCustomerMonthlyStatementReport,customerPdfAttachment} from './customerEmailDocuments.mjs';
import {readCustomerChequeEmailSource} from './customerChequeEmailSource.mjs';
import {customerEmailQueueSource,reminderKinds} from './customerEmailQueueSource.mjs';
import {readCustomerReminderEmailSource} from './customerReminderEmailSource.mjs';
import {readCustomerStatementEmailSource} from './customerStatementEmailSource.mjs';
import {readCustomerSettlementEmailSource} from './customerSettlementEmailSource.mjs';
import {readCustomerReturnEmailSource,returnEmailKinds} from './customerReturnEmailSource.mjs';
import {readCustomerFifoEmailSource} from './customerFifoEmailSource.mjs';
import {readCustomerRefundEmailSource} from './customerRefundEmailSource.mjs';
const kinds=['invoice','refund-payment','fifo-receipt','payment-receipt','registration','quotation','cheque-status','monthly-statement','settled-account',...reminderKinds,...returnEmailKinds];
const cents=n=>{if(typeof n!=='number'||!Number.isSafeInteger(Math.round(n*100))||n<0||Math.abs(n*100-Math.round(n*100))>0.00001)throw Error('Invalid saved amount.');return Math.round(n*100);};
const bindingSql="SELECT o.id,o.shop_id,o.customer_id,o.customer_created_at::text AS incarnation,o.preference_revision,o.recipient,o.kind,o.source_id FROM "+customerEmailQueueSource+" o JOIN customers c ON c.shop_id=o.shop_id AND c.id=o.customer_id AND c.created_at=o.customer_created_at AND c.email=o.recipient JOIN ars_customer_email_preferences p ON p.shop_id=o.shop_id AND p.customer_id=o.customer_id AND p.customer_created_at=o.customer_created_at AND p.email=o.recipient AND p.revision=o.preference_revision AND p.enabled JOIN ars_customer_email_verification v ON v.shop_id=o.shop_id AND v.customer_id=o.customer_id AND v.customer_created_at=o.customer_created_at AND v.email=o.recipient AND v.preference_revision=o.preference_revision AND v.verified_at IS NOT NULL WHERE o.id=$1 AND o.shop_id=$2 AND o.state='held' AND o.customer_id<>'cust-walkin' AND o.kind IN ('invoice','payment-receipt','fifo-receipt','registration','quotation','cheque-status','upcoming-reminder','due-reminder','overdue-reminder','monthly-statement','settled-account','invoice-cancellation','partial-return','refund-payment') AND p.kinds ? CASE WHEN o.kind='fifo-receipt' THEN 'payment-receipt' WHEN o.kind IN ('invoice-cancellation','partial-return','refund-payment') THEN 'sales-return' ELSE o.kind END";
async function readBinding(db,jobId,shopId){
 const rows=(await db.query(bindingSql,[jobId,shopId])).rows;
 const row=rows.length===1?rows[0]:null;
 return row&&row.id===jobId&&row.shop_id===shopId&&row.customer_id!=='cust-walkin'&&kinds.includes(row.kind)&&validNotificationEmail(row.recipient)?row:null;
}
const same=(a,b)=>a&&b&&['id','shop_id','customer_id','incarnation','preference_revision','recipient','kind','source_id'].every(k=>a[k]===b[k]);
async function invoiceSource(c,j){
 const args=[j.shop_id,j.customer_id,j.source_id];
 const t=(await c.query("SELECT t.*,d.due_date::text AS due_day FROM sales_transactions t LEFT JOIN ars_invoice_due_dates d ON d.shop_id=t.shop_id AND d.invoice_id=t.id WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.id=$3 AND t.status='Completed' AND NOT EXISTS(SELECT 1 FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id)",args)).rows[0];
 if(!t||!t.invoice_number||!t.customer_name||t.shop_id!==j.shop_id||t.customer_id!==j.customer_id||t.id!==j.source_id||t.status!=='Completed')throw Error('Invoice source unavailable.');
 const items=(await c.query("SELECT i.* FROM sales_transaction_items i JOIN sales_transactions t ON t.id=i.transaction_id WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.id=$3 ORDER BY i.id",args)).rows.map(x=>({productId:x.product_id,productName:x.product_name,invoiceDescription:x.invoice_description,variantId:x.variant_id,variantName:x.variant_name,variantUnit:x.variant_unit,variantSku:x.variant_sku,sellingUnitId:x.selling_unit_id,sellingUnitLabel:x.selling_unit_label,baseUnitsPerSaleUnit:x.base_units_per_sale_unit,quantity:Number(x.quantity),sellingPrice:Number(x.selling_price),discount:Number(x.discount),discountAmount:Number(x.discount_amount)}));
 if(!items.length||items.some(x=>!x.productName||!Number.isFinite(x.quantity)||x.quantity<=0||cents(x.sellingPrice)<0||!Number.isFinite(x.discount)||x.discount<0||x.discount>100||cents(x.discountAmount)<0))throw Error('Invalid saved invoice items.');
 const invoice={id:t.id,shopId:t.shop_id,customerId:t.customer_id,invoiceNumber:t.invoice_number,date:new Date(t.date).toISOString(),customerName:t.customer_name,customerPhone:t.customer_phone,customerAddress:t.customer_address,cashierName:t.cashier_name,salesRepId:t.sales_rep_id,salesRepName:t.sales_rep_name,creditDueDate:t.due_day,subtotal:Number(t.subtotal),tax:Number(t.tax),discountAmount:Number(t.discount_amount),total:Number(t.total),cashReceived:t.cash_received==null?undefined:Number(t.cash_received),paymentMethod:t.payment_method,paymentStatus:t.payment_status,wholesaleMeta:t.wholesale_meta,status:t.status,items};
 if(cents(invoice.subtotal)-cents(invoice.discountAmount)+cents(invoice.tax)!==cents(invoice.total))throw Error('Invoice totals require reconciliation.');
 return invoice;
}
async function receiptSource(c,j){
 const args=[j.shop_id,j.customer_id,j.source_id];
 const p=(await c.query("SELECT p.id,p.shop_id,p.customer_id,p.customer_name,p.date::text AS day,p.amount,p.payment_method,p.invoice_id,p.receipt_snapshot FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.id=$3 AND EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount) AND NOT EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Invoice Refund') AND NOT EXISTS(SELECT 1 FROM ars_historical_receivable_payments h WHERE h.shop_id=p.shop_id AND h.payment_id=p.id) AND (p.invoice_id IS NULL OR EXISTS(SELECT 1 FROM sales_transactions t WHERE t.shop_id=p.shop_id AND t.customer_id=p.customer_id AND t.id=p.invoice_id AND t.status='Completed')) AND (p.payment_method IN ('Cash','Bank Transfer') OR (p.payment_method='Cheque' AND EXISTS(SELECT 1 FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.customer_id=p.customer_id AND q.payment_id=p.id AND q.status='Cleared' AND q.amount=p.amount)))",args)).rows[0];
 if(!p||p.id!==j.source_id||p.shop_id!==j.shop_id||p.customer_id!==j.customer_id||!p.receipt_snapshot)throw Error('Payment source unavailable.');
 const s=p.receipt_snapshot,amount=Number(p.amount);
 if(p.invoice_id&&(cents(s.invoiceTotal)-cents(s.previousPayments)-cents(s.returnReduction??0)-cents(amount)!==cents(s.balanceAfter)))throw Error('Payment receipt requires reconciliation.');
 if(!p.invoice_id&&(s.invoiceNumber||s.invoiceTotal!==undefined))throw Error('Historical receipt requires dedicated preparation.');
 return {reference:p.id,customerName:p.customer_name,date:p.day,amount,method:p.payment_method,balanceAfter:s.balanceAfter,balanceScope:p.invoice_id?'invoice':'account',invoiceNumber:p.invoice_id?s.invoiceNumber:undefined};
}
// Strict sending policy: held legacy invoices and unallocated receipts need
// dedicated reconciliation before automatic transport is enabled for them.
function invoiceLinesReconcile(source){
 try{reconcileCustomerDocumentTotals(source,'invoice');return true;}catch{return false;}
}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// TEST checkout can complete before ledger activation. Only the installed TEST
// caller opts in. Recheck on every validation in the same snapshot as the
// completed sale, named customer, line amounts and absence of sales returns.
async function currentFinancialEvidence(c,j,source,allowUnpostedTestInvoice){
 if(j.kind==='invoice'){
  if(!invoiceLinesReconcile(source))return false;
  const rows=(await c.query("SELECT 1 FROM ars_gl_journals g WHERE g.shop_id=$1 AND g.source_kind='Sale' AND g.source_id=$2 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=g.shop_id AND v.source_kind='Reversal' AND v.source_id=g.id)",[j.shop_id,j.source_id])).rows;
  if(rows.length || allowUnpostedTestInvoice!==true)return rows.length===1;
  // A reversed journal must never be treated as an unposted sale. Even a
  // disabled shop with historical sale postings needs accounting review.
  const eligible=await c.query(`SELECT TRUE AS eligible
    WHERE NOT EXISTS (SELECT 1 FROM ars_gl_cutover WHERE shop_id=$1 AND posting_enabled IS DISTINCT FROM FALSE)
      AND NOT EXISTS (SELECT 1 FROM ars_gl_journals WHERE shop_id=$1 AND source_kind='Sale')
      AND EXISTS (SELECT 1 FROM sales_transactions t
        WHERE t.shop_id=$1 AND t.id=$2 AND t.customer_id=$3 AND t.status='Completed'
          AND t.date >= $4::timestamptz
          AND NOT EXISTS (SELECT 1 FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id))`,
    [j.shop_id,j.source_id,j.customer_id,j.incarnation]);
  return eligible.rows.length===1 && eligible.rows[0].eligible===true;
 }
 if(j.kind==='payment-receipt'){
  if(source.balanceScope!=='invoice'||!source.invoiceNumber)return false;
  const rows=(await c.query("SELECT 1 FROM customer_credit_payments p JOIN sales_transactions t ON t.shop_id=p.shop_id AND t.id=p.invoice_id AND t.customer_id=p.customer_id JOIN ars_gl_journals g ON g.shop_id=p.shop_id AND g.source_kind='CustomerCollection' AND g.source_id=p.id AND g.posting_date=p.date JOIN ars_gl_journals s ON s.shop_id=t.shop_id AND s.source_kind='Sale' AND s.source_id=t.id WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.id=$3 AND t.status='Completed' AND t.invoice_number=$4 AND t.total=(p.receipt_snapshot->>'invoiceTotal')::numeric AND NOT EXISTS(SELECT 1 FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id) AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=p.shop_id AND v.source_kind='Reversal' AND v.source_id IN (g.id,s.id))",[j.shop_id,j.customer_id,j.source_id,source.invoiceNumber])).rows;
  return rows.length===1;
 }
 return false;
}
async function registrationSource(c,j){
 const row=(await c.query('SELECT id,shop_id,name FROM customers WHERE shop_id=$1 AND id=$2 AND id=$3 AND created_at=$4::timestamptz',[j.shop_id,j.customer_id,j.source_id,j.incarnation])).rows[0];
 if(!row||row.id!==j.customer_id||row.id!==j.source_id||row.shop_id!==j.shop_id)throw Error('Registration source unavailable.');
 return {customerName:row.name};
}
async function quotationSource(c,j){
 const q=(await c.query("SELECT id,shop_id,customer_id,customer_name,quote_number,(date AT TIME ZONE 'Asia/Colombo')::date::text AS day,valid_until::text,subtotal,tax,discount_amount,total,items,status FROM quotations WHERE shop_id=$1 AND customer_id=$2 AND id=$3 AND status='Sent' AND (valid_until IS NULL OR valid_until >= (NOW() AT TIME ZONE 'Asia/Colombo')::date)",[j.shop_id,j.customer_id,j.source_id])).rows[0];
 if(!q||q.id!==j.source_id||q.shop_id!==j.shop_id||q.customer_id!==j.customer_id||q.status!=='Sent'||!Array.isArray(q.items)||!q.items.length||q.items.length>100)throw Error('Quotation source unavailable.');
 const source={customerName:q.customer_name,quoteNumber:q.quote_number,day:q.day,validUntil:q.valid_until,total:Number(q.total),subtotal:Number(q.subtotal),discountAmount:Number(q.discount_amount),tax:Number(q.tax),items:q.items};
 if(q.items.some(i=>typeof i?.productName!=='string'||!i.productName.trim()))throw Error('Quotation line requires reconciliation.');
 reconcileCustomerDocumentTotals(source,'quotation');
 return source;
}
export async function prepareHeldCustomerEmail({db,jobId,shop,allowUnpostedTestInvoice=false,renderInvoice,renderQuotation,readAging,readStatement,renderStatement}){
 if(typeof jobId!=='string'||!jobId||typeof shop?.id!=='string'||!shop.id||typeof shop.name!=='string'||!shop.name.trim())throw Error('Trusted shop scope required.');
 const c=await db.connect();let job,source;
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  job=await readBinding(c,jobId,shop.id);
  if(!job){await c.query('COMMIT');return null;}
  source=job.kind==='invoice'?await invoiceSource(c,job):job.kind==='payment-receipt'?await receiptSource(c,job):job.kind==='fifo-receipt'?await readCustomerFifoEmailSource(c,job):job.kind==='refund-payment'?await readCustomerRefundEmailSource(c,job):job.kind==='registration'?await registrationSource(c,job):job.kind==='cheque-status'?await readCustomerChequeEmailSource(c,job):reminderKinds.includes(job.kind)?await readCustomerReminderEmailSource(c,job,readAging):job.kind==='monthly-statement'?await readCustomerStatementEmailSource(c,job,readStatement):job.kind==='settled-account'?await readCustomerSettlementEmailSource(c,job,readAging):returnEmailKinds.includes(job.kind)?await readCustomerReturnEmailSource(c,job):await quotationSource(c,job);
  if(!source)throw Error('Refund payment source requires review.');
  if(job.kind==='invoice'&&source.wholesaleMeta?.lineMathVersion===1)reconcileCustomerDocumentTotals(source,'invoice');
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 let message,transportSnapshot;
 if(job.kind==='invoice'){
  if(typeof renderInvoice!=='function')throw Error('Approved invoice renderer required.');
  const pdf=await renderInvoice(source,shop);
  if(!Buffer.isBuffer(pdf)||pdf.length<10||pdf.length>5*1024*1024||pdf.subarray(0,5).toString()!=='%PDF-'||!pdf.subarray(-1024).toString().trimEnd().endsWith('%%EOF'))throw Error('Invalid invoice PDF.');
  transportSnapshot={invoice:Object.fromEntries(['id','invoiceNumber','customerName','date','paymentMethod','total'].map(k=>[k,source[k]])),attachment:{content:pdf.toString('base64')}};
  message={...invoiceEmail({invoice:source,shopName:shop.name,copyType:'Original Copy'}),attachments:[{filename:'Invoice-'+source.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,100)+'.pdf',contentType:'application/pdf',content:pdf}]};
 }else if(job.kind==='quotation'){
  if(typeof renderQuotation!=='function')throw Error('Approved quotation renderer required.');
  const report=buildCustomerQuotationReport(source);
  const attachment=customerPdfAttachment(await renderQuotation(report,shop),report.filename);
  message={...customerQuotationEmail({...source,attached:true},shop.name),attachments:[attachment]};
  transportSnapshot={quotation:{id:job.source_id,...Object.fromEntries(['customerName','quoteNumber','day','validUntil','total'].map(k=>[k,source[k]]))},attachment:{content:attachment.content.toString('base64')}};
 }else if(job.kind==='refund-payment'){
  transportSnapshot={...source};message=customerRefundPaymentEmail(source,shop.name);
 }else if(job.kind==='fifo-receipt'){
  transportSnapshot=Object.fromEntries(['reference','customerName','date','amount','method','balanceAfter','billCount','saleAmount','historicalAmount'].map(k=>[k,source[k]]));message=customerFifoReceiptEmail(transportSnapshot,shop.name);
 }else if(returnEmailKinds.includes(job.kind)){
  transportSnapshot={...source};message=customerSalesReturnEmail(source,shop.name);
 }else if(job.kind==='settled-account'){
  transportSnapshot={...source};message=customerSettledAccountEmail(source,shop.name);
 }else if(job.kind==='monthly-statement'){
  if(typeof renderStatement!=='function')throw Error('Approved statement renderer required.');
  const report=buildCustomerMonthlyStatementReport(source,source.customerName);
  const attachment=customerPdfAttachment(await renderStatement(report,shop),report.filename);
  message={...customerMonthlyStatementEmail({...source,attached:true},shop.name),attachments:[attachment]};
  transportSnapshot={statement:Object.fromEntries(['customerName','from','to','opening','debit','credit','closing'].map(k=>[k,source[k]])),attachment:{content:attachment.content.toString('base64')}};
 }else if(reminderKinds.includes(job.kind)){
  transportSnapshot={...source};message=customerOutstandingReminderEmail(source,shop.name);
 }else if(job.kind==='cheque-status'){
  transportSnapshot={...source};message=customerChequeStatusEmail(source,shop.name);
 }else if(job.kind==='payment-receipt')message=customerPaymentReceiptEmail(source,shop.name);
 else if(job.kind==='registration')message=customerRegistrationConfirmationEmail(source,shop.name);
 else throw Error('Unsupported customer notification.');
 if(job.kind==='registration')transportSnapshot={customerName:source.customerName};
 if(job.kind==='payment-receipt')transportSnapshot=Object.fromEntries(Object.entries(source).filter(([,v])=>v!==undefined));
 // Recheck the binding after rendering. Preparation is not permission to send.
 if(!same(job,await readBinding(db,jobId,shop.id)))return null;
 // Capture immutable digests in the closure, not a writable flag on the job.
 // Check the exact source, attachment bytes and submitted snapshot on every
 // admission callback. No PDF regeneration or network call is needed.
 const sourceDigest=digest(source),transportDigest=transportSnapshot?digest(transportSnapshot):null;
 const validateSource=async(candidate=transportSnapshot)=>{
  if(!transportDigest||digest(transportSnapshot)!==transportDigest||digest(candidate)!==transportDigest)return false;
  const current=await db.connect();
  try{
   await current.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const live=await readBinding(current,jobId,shop.id);
   let valid=false;
   if(same(job,live)&&kinds.includes(live.kind)){
    const saved=live.kind==='invoice'?await invoiceSource(current,live):live.kind==='fifo-receipt'?await readCustomerFifoEmailSource(current,live):live.kind==='refund-payment'?await readCustomerRefundEmailSource(current,live):live.kind==='registration'?await registrationSource(current,live):live.kind==='quotation'?await quotationSource(current,live):live.kind==='cheque-status'?await readCustomerChequeEmailSource(current,live):reminderKinds.includes(live.kind)?await readCustomerReminderEmailSource(current,live,readAging):live.kind==='monthly-statement'?await readCustomerStatementEmailSource(current,live,readStatement):live.kind==='settled-account'?await readCustomerSettlementEmailSource(current,live,readAging):returnEmailKinds.includes(live.kind)?await readCustomerReturnEmailSource(current,live):await receiptSource(current,live);
    valid=digest(saved)===sourceDigest&&(['registration','quotation','cheque-status','monthly-statement','settled-account','fifo-receipt','refund-payment',...reminderKinds,...returnEmailKinds].includes(live.kind)||await currentFinancialEvidence(current,live,saved,allowUnpostedTestInvoice));
   }
   await current.query('COMMIT');
   return valid&&digest(transportSnapshot)===transportDigest&&digest(candidate)===transportDigest;
  }catch{try{await current.query('ROLLBACK');}catch{}return false;}finally{current.release();}
 };
 return {job:{id:job.id,shopId:job.shop_id,customerId:job.customer_id,incarnation:job.incarnation,kind:job.kind,sourceId:job.source_id,preferenceRevision:job.preference_revision},recipient:job.recipient,message,transportSnapshot,validateSource,deliveryAvailable:false};
}
