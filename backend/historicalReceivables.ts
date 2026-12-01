import {postFinancialJournal} from './financialJournalPosting';
import type {Pool,PoolClient} from 'pg';

export async function initHistoricalReceivables(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_historical_receivable_drafts (
 shop_id TEXT NOT NULL,id TEXT NOT NULL,customer_id TEXT NOT NULL,bill_number TEXT NOT NULL,
 bill_date DATE NOT NULL,due_date DATE,original_amount NUMERIC(12,2) NOT NULL CHECK(original_amount>0),
 previously_paid NUMERIC(12,2) NOT NULL CHECK(previously_paid>=0 AND previously_paid<original_amount),
 evidence TEXT NOT NULL,recorded_by TEXT NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,id)
 );
 CREATE TABLE IF NOT EXISTS ars_historical_receivable_reviews (
 shop_id TEXT NOT NULL,id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN ('Verified','Rejected')),
 evidence TEXT NOT NULL,reviewed_by TEXT NOT NULL,reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,id),FOREIGN KEY(shop_id,id) REFERENCES ars_historical_receivable_drafts(shop_id,id)
 );
 CREATE TABLE IF NOT EXISTS ars_historical_receivable_activations (
 shop_id TEXT NOT NULL,id TEXT NOT NULL,customer_id TEXT NOT NULL,opening_amount NUMERIC(12,2) NOT NULL CHECK(opening_amount>0),
 evidence TEXT NOT NULL,activated_by TEXT NOT NULL,activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,id),FOREIGN KEY(shop_id,id) REFERENCES ars_historical_receivable_drafts(shop_id,id)
 );
 CREATE TABLE IF NOT EXISTS ars_historical_receivable_payments (
 shop_id TEXT NOT NULL,bill_id TEXT NOT NULL,payment_id TEXT NOT NULL UNIQUE,
 PRIMARY KEY(shop_id,payment_id),FOREIGN KEY(shop_id,bill_id) REFERENCES ars_historical_receivable_activations(shop_id,id)
 );
 CREATE UNIQUE INDEX IF NOT EXISTS ars_historical_receivable_bill_unique ON ars_historical_receivable_drafts(shop_id,customer_id,lower(bill_number));`);
}
const validDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>='1900-01-01'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const validMoney=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=9999999999.99&&Math.abs(v*100-Math.round(v*100))<0.0001;

export async function listHistoricalReceivables(db:Pool,shopId:string){
 const result=await db.query(`SELECT d.id,d.customer_id,c.name AS customer_name,d.bill_number,d.bill_date::text,d.due_date::text,d.original_amount::text,d.previously_paid::text,(d.original_amount-d.previously_paid-COALESCE(p.collected,0))::text AS outstanding,a.activated_at,a.activated_by,(a.activated_at AT TIME ZONE 'Asia/Colombo')::date::text AS activation_day,a.opening_amount::text AS opening_amount,COALESCE(p.collected,0)::text AS collected,d.evidence,d.recorded_by,d.recorded_at,r.decision,r.reviewed_by,r.reviewed_at,r.evidence AS review_evidence
 FROM ars_historical_receivable_drafts d LEFT JOIN customers c ON c.id=d.customer_id AND c.shop_id=d.shop_id LEFT JOIN ars_historical_receivable_reviews r ON r.shop_id=d.shop_id AND r.id=d.id LEFT JOIN ars_historical_receivable_activations a ON a.shop_id=d.shop_id AND a.id=d.id LEFT JOIN LATERAL (SELECT SUM(cp.amount) AS collected FROM ars_historical_receivable_payments h JOIN customer_credit_payments cp ON cp.shop_id=h.shop_id AND cp.id=h.payment_id WHERE h.shop_id=d.shop_id AND h.bill_id=d.id) p ON TRUE WHERE d.shop_id=$1 ORDER BY d.bill_date,d.bill_number,d.id`,[shopId]);
 return result.rows.map(r=>({...r,original_amount:Number(r.original_amount),previously_paid:Number(r.previously_paid),outstanding:Number(r.outstanding),collected:Number(r.collected),status:r.activated_at?(Number(r.outstanding)===0?'Settled':'Active'):r.decision==='Rejected'?'Rejected':r.decision==='Verified'?'Verified — awaiting posting':'Awaiting reconciliation'}));
}

export async function registerHistoricalReceivable(db:Pool,shopId:string,actor:string,input:any){
 const {id,customerId,billDate,dueDate,originalAmount,previouslyPaid}=input||{};
 const billNumber=typeof input?.billNumber==='string'?input.billNumber.trim():'';
 const evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(!shopId||!actor||typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(id)||typeof customerId!=='string'||!customerId||!billNumber||billNumber.length>100||!validDay(billDate)|| (dueDate!=null&&dueDate!==''&&(!validDay(dueDate)||dueDate<billDate))||!validMoney(originalAmount)||!validMoney(previouslyPaid)||originalAmount<=previouslyPaid||!evidence||evidence.length>500)throw Error('Invalid historical bill details.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['historical-receivable',shopId,customerId])]);
 const old=await client.query('SELECT customer_id,bill_number,bill_date::text,due_date::text,original_amount,previously_paid,evidence,recorded_by FROM ars_historical_receivable_drafts WHERE shop_id=$1 AND id=$2',[shopId,id]);
 if(old.rowCount){const o=old.rows[0];if(o.customer_id!==customerId||o.bill_number!==billNumber||o.bill_date!==billDate||o.due_date!==(dueDate||null)||Number(o.original_amount)!==originalAmount||Number(o.previously_paid)!==previouslyPaid||o.evidence!==evidence||o.recorded_by!==actor)throw Error('Historical request identifier already used.');await client.query('COMMIT');return {id,replayed:true,posted:false};}
 const today=(await client.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 if(billDate>today)throw Error('Historical bill date cannot be in the future.');
 if(!(await client.query('SELECT id FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rowCount)throw Error('Customer not found in this branch.');
 if((await client.query('SELECT 1 FROM sales_transactions WHERE shop_id=$1 AND lower(invoice_number)=lower($2) LIMIT 1',[shopId,billNumber])).rowCount)throw Error('Bill number already exists in sales.');
 if((await client.query('SELECT 1 FROM ars_historical_receivable_drafts WHERE shop_id=$1 AND customer_id=$2 AND lower(bill_number)=lower($3)',[shopId,customerId,billNumber])).rowCount)throw Error('Historical bill already registered.');
 await client.query('INSERT INTO ars_historical_receivable_drafts(shop_id,id,customer_id,bill_number,bill_date,due_date,original_amount,previously_paid,evidence,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[shopId,id,customerId,billNumber,billDate,dueDate||null,originalAmount,previouslyPaid,evidence,actor]);
 await client.query('COMMIT');return {id,replayed:false,posted:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

/** Documentary verification only: never changes operational balances or posts a journal. */
export async function reviewHistoricalReceivable(db:Pool,shopId:string,actor:string,id:string,input:any){
 const decision=input?.decision,evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(!shopId||!actor||!/^[-a-zA-Z0-9_]{1,100}$/.test(id)||!['Verified','Rejected'].includes(decision)||!evidence||evidence.length>500)throw Error('Invalid historical review.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 const draft=(await client.query('SELECT * FROM ars_historical_receivable_drafts WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,id])).rows[0];
 if(!draft)throw Error('Historical bill not found.');
 const prior=(await client.query('SELECT decision,evidence,reviewed_by FROM ars_historical_receivable_reviews WHERE shop_id=$1 AND id=$2',[shopId,id])).rows[0];
 if(prior){if(prior.decision!==decision||prior.evidence!==evidence||prior.reviewed_by!==actor)throw Error('Historical bill already reviewed.');await client.query('COMMIT');return {id,replayed:true,posted:false};}
 if(decision==='Verified'){
 if(!(await client.query('SELECT id FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,draft.customer_id])).rowCount)throw Error('Customer not found in this branch.');
 if((await client.query('SELECT 1 FROM sales_transactions WHERE shop_id=$1 AND lower(invoice_number)=lower($2)',[shopId,draft.bill_number])).rowCount)throw Error('Bill number already exists in sales.');
 }
 await client.query('INSERT INTO ars_historical_receivable_reviews(shop_id,id,decision,evidence,reviewed_by) VALUES($1,$2,$3,$4,$5)',[shopId,id,decision,evidence,actor]);
 await client.query('COMMIT');return {id,replayed:false,posted:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

/** Activate verified opening debts only before GL cutover. Customer's recorded balance must exactly match existing invoice and historical debt balances. */
export async function activateHistoricalReceivable(db:Pool,shopId:string,actor:string,id:string,input:any){
 const evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(!shopId||!actor||!/^[-a-zA-Z0-9_]{1,100}$/.test(id)||!evidence||evidence.length>500||input?.confirmNewDebt!==true)throw Error('Opening activation requires explicit confirmation and evidence.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 const d=(await client.query("SELECT d.*,r.decision FROM ars_historical_receivable_drafts d JOIN ars_historical_receivable_reviews r ON r.shop_id=d.shop_id AND r.id=d.id WHERE d.shop_id=$1 AND d.id=$2 FOR UPDATE OF d",[shopId,id])).rows[0];
 if(!d||d.decision!=='Verified')throw Error('Only verified historical bills can be activated.');
 const old=(await client.query('SELECT * FROM ars_historical_receivable_activations WHERE shop_id=$1 AND id=$2',[shopId,id])).rows[0];
 if(old){if(old.evidence!==evidence||old.activated_by!==actor)throw Error('Historical bill already activated.');await client.query('COMMIT');return {id,replayed:true};}
 const gl=await client.query('SELECT posting_enabled FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId]);
 if(gl.rows[0]?.posting_enabled)throw Error('Accounting already active. Use an audited opening adjustment.');
 const c=(await client.query('SELECT credit_balance FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,d.customer_id])).rows[0];
 if(!c)throw Error('Customer not found in this branch.');
 if((await client.query('SELECT 1 FROM sales_transactions WHERE shop_id=$1 AND lower(invoice_number)=lower($2)',[shopId,d.bill_number])).rowCount)throw Error('Bill number already exists in sales.');
 const reconciliation=(await client.query(`SELECT
 COALESCE((SELECT SUM(t.total-COALESCE((SELECT SUM(p.amount) FROM customer_credit_payments p WHERE p.shop_id=t.shop_id AND p.customer_id=t.customer_id AND p.invoice_id=t.id),0)) FROM sales_transactions t WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.payment_method='Credit Account' AND t.status='Completed'),0)
 + COALESCE((SELECT SUM(a.opening_amount-COALESCE((SELECT SUM(p.amount) FROM ars_historical_receivable_payments h JOIN customer_credit_payments p ON p.id=h.payment_id AND p.shop_id=h.shop_id WHERE h.shop_id=a.shop_id AND h.bill_id=a.id),0)) FROM ars_historical_receivable_activations a WHERE a.shop_id=$1 AND a.customer_id=$2),0) AS expected,
 EXISTS(SELECT 1 FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.invoice_id IS NULL AND NOT EXISTS(SELECT 1 FROM ars_historical_receivable_payments h WHERE h.shop_id=p.shop_id AND h.payment_id=p.id)) AS unallocated`,[shopId,d.customer_id])).rows[0];
 if(reconciliation.unallocated||Math.round(Number(reconciliation.expected)*100)!==Math.round(Number(c.credit_balance)*100))throw Error('Customer balance requires reconciliation before opening activation.');
 const amount=(Math.round(Number(d.original_amount)*100)-Math.round(Number(d.previously_paid)*100))/100;
 if(!validMoney(amount)||amount<=0||Number(c.credit_balance)+amount>9999999999.99)throw Error('Opening amount exceeds supported balance.');
 await client.query('INSERT INTO ars_historical_receivable_activations(shop_id,id,customer_id,opening_amount,evidence,activated_by) VALUES($1,$2,$3,$4,$5,$6)',[shopId,id,d.customer_id,amount,evidence,actor]);
 await client.query('UPDATE customers SET credit_balance=credit_balance+$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[amount,shopId,d.customer_id]);
 await client.query('COMMIT');return {id,replayed:false,openingAmount:amount};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

/** Collect against a separately activated opening bill, never against a fabricated sale. */
export async function collectHistoricalReceivable(db:Pool,shopId:string,actor:string,billId:string,input:any){
 const {requestId,amount,date,method,accountId}=input||{};
 const note=typeof input?.note==='string'?input.note.trim():'';
 if(!shopId||!actor||!/^[-a-zA-Z0-9_]{1,100}$/.test(billId)||typeof requestId!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(requestId)||!validMoney(amount)||amount<=0||!validDay(date)||!['Cash','Bank Transfer'].includes(method)||typeof accountId!=='string'||!accountId||note.length>500)throw Error('Invalid historical collection details.');
 const id='historical-collection-'+shopId+'-'+requestId;
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
 const prior=(await client.query(`SELECT p.*,p.date::text AS day,h.bill_id,m.account_id FROM customer_credit_payments p JOIN ars_historical_receivable_payments h ON h.shop_id=p.shop_id AND h.payment_id=p.id JOIN ars_financial_movements m ON m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' WHERE p.shop_id=$1 AND p.id=$2`,[shopId,id])).rows[0];
 if(prior){if(prior.bill_id!==billId||Number(prior.amount)!==amount||prior.day!==date||prior.payment_method!==method||prior.account_id!==accountId||prior.created_by!==actor||(prior.note||'')!==note)throw Error('Historical payment request already used.');await client.query('COMMIT');return {id,replayed:true,receipt:prior.receipt_snapshot};}
 const d=(await client.query(`SELECT a.*,d.bill_number,d.bill_date::text AS bill_day,d.original_amount,d.previously_paid,(a.activated_at AT TIME ZONE 'Asia/Colombo')::date::text AS activation_day FROM ars_historical_receivable_activations a JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id WHERE a.shop_id=$1 AND a.id=$2 FOR UPDATE OF a`,[shopId,billId])).rows[0];
 if(!d)throw Error('Historical bill is not active.');
 const today=(await client.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 if(date<d.activation_day||date>today)throw Error('Payment date is outside the permitted collection period.');
 const customer=(await client.query('SELECT name,credit_balance FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,d.customer_id])).rows[0];
 if(!customer)throw Error('Customer not found in this branch.');
 const paid=(await client.query('SELECT COALESCE(SUM(p.amount),0) AS paid FROM ars_historical_receivable_payments h JOIN customer_credit_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id WHERE h.shop_id=$1 AND h.bill_id=$2',[shopId,billId])).rows[0];
 const cents=Math.round(amount*100),opening=Math.round(Number(d.opening_amount)*100),collected=Math.round(Number(paid.paid)*100);
 if(cents>opening-collected||cents>Math.round(Number(customer.credit_balance)*100))throw Error('Payment exceeds historical outstanding balance.');
 const reserved=(await client.query("SELECT COALESCE(SUM(amount) FILTER (WHERE historical_bill_id=$2),0) AS total, COALESCE(SUM(amount),0) AS customer_total FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$3 AND status IN ('Received','Deposited')",[shopId,billId,d.customer_id])).rows[0];
 if(opening-collected-cents<Math.round(Number(reserved.total)*100)||Math.round(Number(customer.credit_balance)*100)-cents<Math.round(Number(reserved.customer_total)*100))throw Error('Payment conflicts with pending historical cheques.');
 const account=(await client.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active FOR UPDATE',[shopId,accountId])).rows[0];
 if(!account||(method==='Cash'?account.kind!=='Office Cash':account.kind!=='Bank'))throw Error('Select an active matching receiving account.');
 const receipt={invoiceNumber:d.bill_number,invoiceTotal:Number(d.original_amount),previousPayments:(Math.round(Number(d.previously_paid)*100)+collected)/100,balanceAfter:(opening-collected-cents)/100};
 await client.query('INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method,note,created_by,invoice_id,receipt_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10::jsonb)',[id,shopId,d.customer_id,customer.name,amount,date,method,note||null,actor,JSON.stringify(receipt)]);
 await client.query('INSERT INTO ars_historical_receivable_payments(shop_id,bill_id,payment_id) VALUES($1,$2,$3)',[shopId,billId,id]);
 await client.query('UPDATE customers SET credit_balance=credit_balance-$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[amount,shopId,d.customer_id]);
 await client.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,$4,'Customer Collection',$5,$6,$7,$8)",['collection-'+id,shopId,accountId,amount,id,actor,date,note||null]);
 await postFinancialJournal(client,shopId,id,'CustomerCollection');
 await client.query('COMMIT');return {id,replayed:false,receipt};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

export async function listHistoricalPayments(db:Pool,shopId:string,billId:string){
 const result=await db.query(`SELECT p.id,p.amount::text,p.date::text AS day,p.payment_method,p.note,p.receipt_snapshot
 FROM ars_historical_receivable_payments h JOIN customer_credit_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id
 WHERE h.shop_id=$1 AND h.bill_id=$2 ORDER BY p.date DESC,p.id DESC`,[shopId,billId]);
 return result.rows.map(r=>({...r,amount:Number(r.amount)}));
}
