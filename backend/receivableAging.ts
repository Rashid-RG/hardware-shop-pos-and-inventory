import type {Pool,PoolClient} from 'pg';

export async function initReceivableAging(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_invoice_due_dates (
 shop_id TEXT NOT NULL,invoice_id TEXT NOT NULL,due_date DATE NOT NULL,
 evidence TEXT NOT NULL,recorded_by TEXT NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,invoice_id)
 );
 CREATE TABLE IF NOT EXISTS ars_overdue_credit_policy(shop_id TEXT PRIMARY KEY,block_overdue BOOLEAN NOT NULL DEFAULT FALSE,changed_by TEXT NOT NULL,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS ars_overdue_credit_policy_history(id BIGSERIAL PRIMARY KEY,shop_id TEXT NOT NULL,block_overdue BOOLEAN NOT NULL,changed_by TEXT NOT NULL,evidence TEXT NOT NULL,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());`);
}

/** Current outstanding snapshot, not a reconstructed historical balance. */
export async function receivableAging(db:Pool|PoolClient,shopId:string){
 const result=await db.query(`WITH today AS (
 SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date AS day
 ), payments AS (
 SELECT p.customer_id,p.invoice_id,SUM(p.amount) AS paid,MAX(p.date)::text AS last_payment_date
 FROM customer_credit_payments p WHERE p.shop_id=$1 AND NOT EXISTS(SELECT 1 FROM ars_historical_receivable_payments h WHERE h.shop_id=p.shop_id AND h.payment_id=p.id) GROUP BY p.customer_id,p.invoice_id
 ), returns AS (
 SELECT customer_id,invoice_id,SUM(receivable_reduction) AS reduction FROM ars_gl_sales_returns WHERE shop_id=$1 GROUP BY customer_id,invoice_id
 ), return_review AS (
 SELECT DISTINCT r.invoice_id FROM ars_gl_sales_returns r
 LEFT JOIN sales_transactions t ON t.shop_id=r.shop_id AND t.id=r.invoice_id
 WHERE r.shop_id=$1 AND (t.customer_id IS DISTINCT FROM r.customer_id OR NOT EXISTS(
 SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=r.shop_id AND j.id=r.journal_id AND j.source_kind='SalesReturn' AND j.source_id=r.id AND j.posting_date=r.return_date
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id)))
 ), invoices AS (
 SELECT 'Sale'::text AS source,t.id,t.invoice_number,t.customer_id,t.customer_name,t.cashier_name AS recorded_sales_by,p.last_payment_date,
 (t.date AT TIME ZONE 'Asia/Colombo')::date AS invoice_day,
 d.due_date,d.evidence AS due_date_evidence,d.recorded_by AS due_date_recorded_by,t.total,COALESCE(p.paid,0) AS paid,
 COALESCE(r.reduction,0) AS return_reduction,EXISTS(SELECT 1 FROM return_review rr WHERE rr.invoice_id=t.id) AS return_requires_review,t.total-COALESCE(p.paid,0)-COALESCE(r.reduction,0) AS outstanding
 FROM sales_transactions t
 LEFT JOIN payments p ON p.invoice_id=t.id AND p.customer_id=t.customer_id
 LEFT JOIN returns r ON r.invoice_id=t.id AND r.customer_id=t.customer_id
 LEFT JOIN ars_invoice_due_dates d ON d.shop_id=t.shop_id AND d.invoice_id=t.id
 WHERE t.shop_id=$1 AND t.payment_method='Credit Account' AND t.status='Completed'
 ), historical AS (
 SELECT 'Historical'::text AS source,a.id,d.bill_number AS invoice_number,a.customer_id,c.name AS customer_name,a.activated_by AS recorded_sales_by,p.last_payment_date,
 d.bill_date AS invoice_day,d.due_date,d.evidence AS due_date_evidence,a.activated_by AS due_date_recorded_by,a.opening_amount AS total,COALESCE(p.paid,0) AS paid,0 AS return_reduction,FALSE AS return_requires_review,a.opening_amount-COALESCE(p.paid,0) AS outstanding
 FROM ars_historical_receivable_activations a JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id
 LEFT JOIN customers c ON c.shop_id=a.shop_id AND c.id=a.customer_id
 LEFT JOIN LATERAL (SELECT SUM(cp.amount) AS paid,MAX(cp.date)::text AS last_payment_date FROM ars_historical_receivable_payments h JOIN customer_credit_payments cp ON cp.shop_id=h.shop_id AND cp.id=h.payment_id WHERE h.shop_id=a.shop_id AND h.bill_id=a.id) p ON TRUE
 WHERE a.shop_id=$1
 ), debts AS (SELECT * FROM invoices UNION ALL SELECT * FROM historical), accounts AS (
 SELECT c.id,c.name,c.credit_balance AS recorded_balance,
 COALESCE((SELECT SUM(q.amount) FROM ars_customer_cheques q WHERE q.shop_id=c.shop_id AND q.customer_id=c.id AND q.status IN ('Received','Deposited')),0) AS pending_cheques,
 COALESCE((SELECT SUM(i.outstanding) FROM invoices i WHERE i.customer_id=c.id),0) AS invoice_balance,
 COALESCE((SELECT SUM(h.outstanding) FROM historical h WHERE h.customer_id=c.id),0) AS historical_balance,
 COALESCE((SELECT p.paid FROM payments p WHERE p.customer_id=c.id AND p.invoice_id IS NULL),0) AS unallocated_payments
 FROM customers c WHERE c.shop_id=$1
 ), lines AS (
 SELECT i.*,q.pending_cheques,today.day-i.invoice_day AS invoice_age,
 CASE WHEN i.due_date IS NULL THEN NULL ELSE GREATEST(today.day-i.due_date,0) END AS overdue_days,
 CASE WHEN i.return_requires_review OR i.outstanding<0 OR i.total<=0 OR i.paid<0 OR q.pending_cheques<0 OR q.pending_cheques>i.outstanding OR i.customer_id IS NULL OR NOT EXISTS(SELECT 1 FROM accounts a WHERE a.id=i.customer_id) THEN 'Review'
 WHEN i.due_date IS NULL THEN 'No due date'
 WHEN i.due_date>=today.day THEN 'Not overdue'
 WHEN today.day-i.due_date<=30 THEN '1–30'
 WHEN today.day-i.due_date<=60 THEN '31–60'
 WHEN today.day-i.due_date<=90 THEN '61–90'
 ELSE '90+' END AS bucket FROM debts i CROSS JOIN today
 LEFT JOIN LATERAL (SELECT COALESCE(SUM(ch.amount),0) AS pending_cheques FROM ars_customer_cheques ch WHERE ch.shop_id=$1 AND ch.customer_id=i.customer_id AND ch.status IN ('Received','Deposited') AND ((i.source='Sale' AND ch.invoice_id=i.id) OR (i.source='Historical' AND ch.historical_bill_id=i.id))) q ON TRUE
 WHERE i.outstanding<>0 OR i.total<=0 OR i.paid<0 OR i.return_requires_review OR q.pending_cheques<>0
 )
 SELECT (SELECT day::text FROM today) AS as_of,
 COALESCE((SELECT jsonb_agg(lines ORDER BY invoice_day,id) FROM lines),'[]'::jsonb) AS invoices,
 COALESCE((SELECT jsonb_agg(a ORDER BY name,id) FROM (SELECT *,recorded_balance-invoice_balance-historical_balance AS difference FROM accounts WHERE recorded_balance<>0 OR invoice_balance<>0 OR historical_balance<>0 OR unallocated_payments<>0 OR pending_cheques<>0 OR EXISTS(SELECT 1 FROM lines l WHERE l.customer_id=accounts.id AND l.bucket='Review')) a),'[]'::jsonb) AS customers`,[shopId]);
 const r=result.rows[0];
 const invoices=r.invoices.map((i:any)=>({...i,total:Number(i.total),paid:Number(i.paid),return_reduction:Number(i.return_reduction),pending_cheques:Number(i.pending_cheques),outstanding:Number(i.outstanding)}));
 const customers=r.customers.map((c:any)=>({...c,recorded_balance:Number(c.recorded_balance),invoice_balance:Number(c.invoice_balance),historical_balance:Number(c.historical_balance),unallocated_payments:Number(c.unallocated_payments),difference:Number(c.difference),pending_cheques:Number(c.pending_cheques),requires_review:false}));
 const reviewIds=new Set(invoices.filter((i:any)=>i.bucket==='Review').map((i:any)=>i.customer_id));
 for(const c of customers)c.requires_review=c.difference!==0||c.unallocated_payments!==0||c.pending_cheques<0||c.pending_cheques>c.recorded_balance||reviewIds.has(c.id);
 const disputed=new Set(customers.filter((c:any)=>c.requires_review).map((c:any)=>c.id));
 for(const i of invoices){if(disputed.has(i.customer_id))i.bucket='Review';}
 const buckets=['Not overdue','1–30','31–60','61–90','90+','No due date','Review'].map(bucket=>({bucket,amount:Math.round(invoices.filter((i:any)=>i.bucket===bucket).reduce((n:number,i:any)=>n+i.outstanding,0)*100)/100}));
 const sum=(rows:any[],field:string)=>Math.round(rows.reduce((n,r)=>n+r[field],0)*100)/100;
 return {asOf:r.as_of,invoices,customers,buckets,recordedReceivable:sum(customers,'recorded_balance'),invoiceOutstanding:sum(customers,'invoice_balance'),historicalOutstanding:sum(customers,'historical_balance'),unallocatedPayments:sum(customers,'unallocated_payments'),pendingCheques:sum(customers,'pending_cheques'),needsReview:customers.filter((c:any)=>c.requires_review).length,invoicesRequiringReview:invoices.filter((i:any)=>i.bucket==='Review').length};
}

/** Register the first verified due date only; changing agreed terms needs an audited amendment. */
export async function registerInvoiceDueDate(db:Pool,input:{shopId:string;invoiceId:string;dueDate:string;evidence:string;recordedBy:string}){
 const {shopId,invoiceId,dueDate,recordedBy}=input,evidence=input.evidence.trim();
 const validDate=/^\d{4}-\d{2}-\d{2}$/.test(dueDate)&&!Number.isNaN(Date.parse(dueDate))&&new Date(dueDate).toISOString().slice(0,10)===dueDate&&dueDate>='1900-01-01'&&dueDate<='9999-12-31';
 if(!shopId||!invoiceId||!recordedBy||!validDate||!evidence||evidence.length>500)throw Error('Valid due date and supporting evidence required.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 const invoice=await client.query("SELECT status,payment_method,customer_id,(date AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM sales_transactions WHERE shop_id=$1 AND id=$2 FOR UPDATE",[shopId,invoiceId]);
 const row=invoice.rows[0];
 if(!row||row.payment_method!=='Credit Account'||!row.customer_id)throw Error('Credit invoice not found in this shop.');
 const prior=await client.query('SELECT due_date::text AS day,evidence,recorded_by FROM ars_invoice_due_dates WHERE shop_id=$1 AND invoice_id=$2',[shopId,invoiceId]);
 if(prior.rowCount){const p=prior.rows[0];if(p.day!==dueDate||p.evidence!==evidence||p.recorded_by!==recordedBy)throw Error('Due date already registered. An audited amendment is required.');await client.query('COMMIT');return {invoiceId,dueDate,replayed:true};}
 if(row.status!=='Completed')throw Error('Only completed credit invoices can receive due dates.');
 if(dueDate<row.day)throw Error('Due date cannot precede the invoice date.');
 const customer=await client.query('SELECT 1 FROM customers WHERE id=$1 AND shop_id=$2',[row.customer_id,shopId]);
 if(!customer.rowCount)throw Error('Customer not found in this shop.');
 await client.query('INSERT INTO ars_invoice_due_dates(shop_id,invoice_id,due_date,evidence,recorded_by) VALUES($1,$2,$3,$4,$5)',[shopId,invoiceId,dueDate,evidence,recordedBy]);
 await client.query('COMMIT');return {invoiceId,dueDate,replayed:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

export async function readOverdueCreditPolicy(db:Pool|PoolClient,shopId:string){
 const row=(await db.query('SELECT block_overdue,changed_by,changed_at FROM ars_overdue_credit_policy WHERE shop_id=$1',[shopId])).rows[0];
 return {blockOverdue:row?.block_overdue===true,changedBy:row?.changed_by||null,changedAt:row?.changed_at||null};
}
export async function setOverdueCreditPolicy(db:Pool,shopId:string,actor:string,blockOverdue:boolean,evidence:string){
 if(!shopId||!actor||typeof blockOverdue!=='boolean'||typeof evidence!=='string'||!evidence.trim()||evidence.length>500)throw Error('Invalid overdue credit policy.');
 const c=await db.connect();try{await c.query('BEGIN');
 await c.query('INSERT INTO ars_overdue_credit_policy(shop_id,block_overdue,changed_by) VALUES($1,$2,$3) ON CONFLICT(shop_id) DO UPDATE SET block_overdue=EXCLUDED.block_overdue,changed_by=EXCLUDED.changed_by,changed_at=NOW()',[shopId,blockOverdue,actor]);
 await c.query('INSERT INTO ars_overdue_credit_policy_history(shop_id,block_overdue,changed_by,evidence) VALUES($1,$2,$3,$4)',[shopId,blockOverdue,actor,evidence.trim()]);
 await c.query('COMMIT');return {blockOverdue};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** Call while the customer's credit balance row is locked by the checkout transaction. */
export async function enforceOverdueCreditPolicy(db:PoolClient,shopId:string,customerId:string){
 const policy=(await db.query('SELECT block_overdue FROM ars_overdue_credit_policy WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0];
 if(!policy?.block_overdue)return;
 const result=await db.query(`SELECT EXISTS(
 SELECT 1 FROM sales_transactions t JOIN ars_invoice_due_dates d ON d.shop_id=t.shop_id AND d.invoice_id=t.id
 WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.payment_method='Credit Account' AND t.status='Completed'
 AND d.due_date<(NOW() AT TIME ZONE 'Asia/Colombo')::date
 AND t.total>COALESCE((SELECT SUM(p.amount) FROM customer_credit_payments p WHERE p.shop_id=t.shop_id AND p.invoice_id=t.id AND p.customer_id=t.customer_id),0)+COALESCE((SELECT SUM(r.receivable_reduction) FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id AND r.customer_id=t.customer_id),0)
 UNION ALL
 SELECT 1 FROM ars_historical_receivable_activations a JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id
 WHERE a.shop_id=$1 AND a.customer_id=$2 AND d.due_date<(NOW() AT TIME ZONE 'Asia/Colombo')::date
 AND a.opening_amount>COALESCE((SELECT SUM(p.amount) FROM ars_historical_receivable_payments h JOIN customer_credit_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id WHERE h.shop_id=a.shop_id AND h.bill_id=a.id),0)
 ) AS blocked`,[shopId,customerId]);
 if(result.rows[0].blocked)throw Error('Credit sale blocked: customer has overdue bills. Collect or reconcile the outstanding balance before granting more credit.');
}
