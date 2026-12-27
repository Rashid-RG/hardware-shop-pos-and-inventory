import {holdCustomerInvoiceEmail} from './customerEmailDelivery.mjs';

// Run inside checkout. A local notification failure must not break billing.
// Dispatch and hosted permission checks happen only after commit.
export async function queueTestInvoiceAtSale(client,invoice){
 const {shopId,customerId,id:invoiceId}=invoice;
 if(!shopId||!customerId||customerId==='cust-walkin')return false;
 // The installed server owns transaction boundaries. Only the independent
 // PostgreSQL test pool uses the ordinary SQL savepoint implementation below.
 if(typeof client.withTestInvoiceQueue==='function'){
  return client.withTestInvoiceQueue(scope=>holdCustomerInvoiceEmail(scope,{shopId,customerId,invoiceId}));
 }
 await client.query('SAVEPOINT customer_invoice_mail');
 try{
  return await holdCustomerInvoiceEmail(client,{shopId,customerId,invoiceId});
 }catch{
  await client.query('ROLLBACK TO SAVEPOINT customer_invoice_mail');
  console.warn('Customer invoice queue unavailable. Review customer delivery history.');
  return false;
 }finally{await client.query('RELEASE SAVEPOINT customer_invoice_mail');}
}

// A manual click can request the first copy only. Never replace an old
// recipient or reopen a cancelled, ambiguous or accepted send.
export async function requestTestInvoice(db,{shopId,customerId,invoiceId,to}){
 if(!shopId||!invoiceId||!customerId||customerId==='cust-walkin'||!to)return 'ineligible';
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  const match=await c.query(`SELECT 1 FROM customers c
   JOIN sales_transactions t ON t.shop_id=c.shop_id AND t.customer_id=c.id
   WHERE c.shop_id=$1 AND c.id=$2 AND t.id=$3 AND c.email=$4
   AND t.status='Completed' AND t.date>=c.created_at
   AND NOT EXISTS(SELECT 1 FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id) FOR UPDATE OF c`,[shopId,customerId,invoiceId,to]);
  if(match.rowCount!==1){await c.query('ROLLBACK');return 'ineligible';}
  const fresh=await holdCustomerInvoiceEmail(c,{shopId,customerId,invoiceId});
  let state='queued';
  if(!fresh){
   const prior=await c.query(`SELECT a.state AS attempt FROM ars_customer_email_outbox o
    JOIN customers c ON c.id=o.customer_id AND c.shop_id=o.shop_id AND c.created_at=o.customer_created_at AND c.email=o.recipient
    JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id AND p.customer_created_at=c.created_at
     AND p.revision=o.preference_revision AND p.email=c.email AND p.enabled AND p.kinds ? 'invoice'
    JOIN ars_customer_email_verification v ON v.shop_id=c.shop_id AND v.customer_id=c.id AND v.customer_created_at=c.created_at
     AND v.preference_revision=p.revision AND v.email=c.email AND v.verified_at IS NOT NULL
    LEFT JOIN ars_customer_email_attempts a ON a.job_id=o.id AND a.shop_id=o.shop_id
    WHERE o.shop_id=$1 AND o.customer_id=$2 AND o.source_id=$3 AND o.kind='invoice' AND o.state='held'`,[shopId,customerId,invoiceId]);
   const row=prior.rows[0];
   state=!row?'ineligible':row.attempt==='accepted'?'accepted':row.attempt?'review':'pending';
  }
  await c.query('COMMIT');
  return state;
 }catch(error){await c.query('ROLLBACK');throw error;}
 finally{c.release();}
}
