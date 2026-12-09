import type {Pool,PoolClient} from 'pg';

export async function initHistoricalPayables(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_historical_payable_drafts (
 shop_id TEXT NOT NULL,id TEXT NOT NULL,supplier_id TEXT NOT NULL,bill_number TEXT NOT NULL,
 bill_date DATE NOT NULL,due_date DATE,original_amount NUMERIC(12,2) NOT NULL CHECK(original_amount>0),
 previously_paid NUMERIC(12,2) NOT NULL CHECK(previously_paid>=0 AND previously_paid<original_amount),
 evidence TEXT NOT NULL,recorded_by TEXT NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,id)
 );
 CREATE TABLE IF NOT EXISTS ars_historical_payable_reviews (
 shop_id TEXT NOT NULL,id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN ('Verified','Rejected')),
 evidence TEXT NOT NULL,reviewed_by TEXT NOT NULL,reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,id),FOREIGN KEY(shop_id,id) REFERENCES ars_historical_payable_drafts(shop_id,id)
 );
 CREATE TABLE IF NOT EXISTS ars_historical_payable_activations (
 shop_id TEXT NOT NULL,id TEXT NOT NULL,supplier_id TEXT NOT NULL,opening_amount NUMERIC(12,2) NOT NULL CHECK(opening_amount>0),
 evidence TEXT NOT NULL,activated_by TEXT NOT NULL,activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,id),FOREIGN KEY(shop_id,id) REFERENCES ars_historical_payable_drafts(shop_id,id)
 );
 CREATE TABLE IF NOT EXISTS ars_historical_payable_payments (
 shop_id TEXT NOT NULL,bill_id TEXT NOT NULL,payment_id TEXT NOT NULL UNIQUE,balance_after NUMERIC(12,2) NOT NULL CHECK(balance_after>=0),
 PRIMARY KEY(shop_id,payment_id),FOREIGN KEY(shop_id,bill_id) REFERENCES ars_historical_payable_activations(shop_id,id)
 );
 CREATE UNIQUE INDEX IF NOT EXISTS ars_historical_payable_bill_unique ON ars_historical_payable_drafts(shop_id,supplier_id,lower(bill_number));`);
}
const validDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>='1900-01-01'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const validMoney=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=9999999999.99&&Math.abs(v*100-Math.round(v*100))<0.0001;

export async function listHistoricalPayables(db:Pool,shopId:string){
 const result=await db.query(`SELECT d.id,d.supplier_id,s.name AS supplier_name,d.bill_number,d.bill_date::text,d.due_date::text,d.original_amount::text,d.previously_paid::text,(d.original_amount-d.previously_paid-COALESCE(p.paid,0))::text AS outstanding,d.evidence,d.recorded_by,d.recorded_at,r.decision,r.reviewed_by,r.reviewed_at,r.evidence AS review_evidence,a.activated_at,a.activated_by,a.evidence AS activation_evidence
 FROM ars_historical_payable_drafts d LEFT JOIN suppliers s ON s.id=d.supplier_id AND s.shop_id=d.shop_id LEFT JOIN ars_historical_payable_reviews r ON r.shop_id=d.shop_id AND r.id=d.id LEFT JOIN ars_historical_payable_activations a ON a.shop_id=d.shop_id AND a.id=d.id LEFT JOIN LATERAL (SELECT SUM(sp.amount) AS paid FROM ars_historical_payable_payments hp JOIN supplier_payments sp ON sp.shop_id=hp.shop_id AND sp.id=hp.payment_id WHERE hp.shop_id=d.shop_id AND hp.bill_id=d.id) p ON TRUE WHERE d.shop_id=$1 ORDER BY d.bill_date,d.bill_number,d.id`,[shopId]);
 return result.rows.map(r=>({...r,original_amount:Number(r.original_amount),previously_paid:Number(r.previously_paid),outstanding:Number(r.outstanding),status:r.activated_at?(Number(r.outstanding)===0?'Settled':'Active'):r.decision==='Rejected'?'Rejected':r.decision==='Verified'?'Verified — not activated':'Awaiting reconciliation'}));
}

export async function registerHistoricalPayable(db:Pool,shopId:string,actor:string,input:any){
 const {id,supplierId,billDate,dueDate,originalAmount,previouslyPaid}=input||{};
 const billNumber=typeof input?.billNumber==='string'?input.billNumber.trim():'';
 const evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(!shopId||!actor||typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(id)||typeof supplierId!=='string'||!supplierId||!billNumber||billNumber.length>100||!validDay(billDate)|| (dueDate!=null&&dueDate!==''&&(!validDay(dueDate)||dueDate<billDate))||!validMoney(originalAmount)||!validMoney(previouslyPaid)||originalAmount<=previouslyPaid||!evidence||evidence.length>500)throw Error('Invalid historical bill details.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['historical-payable',shopId,supplierId])]);
 const old=await client.query('SELECT supplier_id,bill_number,bill_date::text,due_date::text,original_amount,previously_paid,evidence,recorded_by FROM ars_historical_payable_drafts WHERE shop_id=$1 AND id=$2',[shopId,id]);
 if(old.rowCount){const o=old.rows[0];if(o.supplier_id!==supplierId||o.bill_number!==billNumber||o.bill_date!==billDate||o.due_date!==(dueDate||null)||Number(o.original_amount)!==originalAmount||Number(o.previously_paid)!==previouslyPaid||o.evidence!==evidence||o.recorded_by!==actor)throw Error('Historical request identifier already used.');await client.query('COMMIT');return {id,replayed:true,posted:false};}
 const today=(await client.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 if(billDate>today)throw Error('Historical bill date cannot be in the future.');
 if(!(await client.query('SELECT id FROM suppliers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,supplierId])).rowCount)throw Error('Supplier not found in this branch.');
 if((await client.query('SELECT 1 FROM purchase_orders WHERE shop_id=$1 AND lower(po_number)=lower($2) AND supplier_id=$3 LIMIT 1',[shopId,billNumber,supplierId])).rowCount)throw Error('Bill reference already exists in purchases.');
 if((await client.query('SELECT 1 FROM ars_historical_payable_drafts WHERE shop_id=$1 AND supplier_id=$2 AND lower(bill_number)=lower($3)',[shopId,supplierId,billNumber])).rowCount)throw Error('Historical bill already registered.');
 await client.query('INSERT INTO ars_historical_payable_drafts(shop_id,id,supplier_id,bill_number,bill_date,due_date,original_amount,previously_paid,evidence,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[shopId,id,supplierId,billNumber,billDate,dueDate||null,originalAmount,previouslyPaid,evidence,actor]);
 await client.query('COMMIT');return {id,replayed:false,posted:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

/** Documentary verification only: never changes operational balances or posts a journal. */
export async function reviewHistoricalPayable(db:Pool,shopId:string,actor:string,id:string,input:any){
 const decision=input?.decision,evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(!shopId||!actor||!/^[-a-zA-Z0-9_]{1,100}$/.test(id)||!['Verified','Rejected'].includes(decision)||!evidence||evidence.length>500)throw Error('Invalid historical review.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 const draft=(await client.query('SELECT * FROM ars_historical_payable_drafts WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,id])).rows[0];
 if(!draft)throw Error('Historical bill not found.');
 const prior=(await client.query('SELECT decision,evidence,reviewed_by FROM ars_historical_payable_reviews WHERE shop_id=$1 AND id=$2',[shopId,id])).rows[0];
 if(prior){if(prior.decision!==decision||prior.evidence!==evidence||prior.reviewed_by!==actor)throw Error('Historical bill already reviewed.');await client.query('COMMIT');return {id,replayed:true,posted:false};}
 if(decision==='Verified'){
 if(!(await client.query('SELECT id FROM suppliers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,draft.supplier_id])).rowCount)throw Error('Supplier not found in this branch.');
 if((await client.query('SELECT 1 FROM purchase_orders WHERE shop_id=$1 AND lower(po_number)=lower($2) AND supplier_id=$3',[shopId,draft.bill_number,draft.supplier_id])).rowCount)throw Error('Bill reference already exists in purchases.');
 }
 await client.query('INSERT INTO ars_historical_payable_reviews(shop_id,id,decision,evidence,reviewed_by) VALUES($1,$2,$3,$4,$5)',[shopId,id,decision,evidence,actor]);
 await client.query('COMMIT');return {id,replayed:false,posted:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}


/** Recognize independently verified opening debt before GL cutover. No stock or cash movement. */
export async function activateHistoricalPayable(db:Pool,shopId:string,actor:string,id:string,input:any){
 const evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(!shopId||!actor||!/^[-a-zA-Z0-9_]{1,100}$/.test(id)||!evidence||evidence.length>500||input?.confirmNewDebt!==true)throw Error('Explicit opening debt confirmation and evidence required.');
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 const d=(await client.query("SELECT d.*,r.decision FROM ars_historical_payable_drafts d JOIN ars_historical_payable_reviews r ON r.shop_id=d.shop_id AND r.id=d.id WHERE d.shop_id=$1 AND d.id=$2 FOR UPDATE OF d",[shopId,id])).rows[0];
 if(!d||d.decision!=='Verified')throw Error('Only verified supplier bills can be activated.');
 const old=(await client.query('SELECT * FROM ars_historical_payable_activations WHERE shop_id=$1 AND id=$2',[shopId,id])).rows[0];
 if(old){if(old.evidence!==evidence||old.activated_by!==actor)throw Error('Historical supplier bill already activated.');await client.query('COMMIT');return {id,replayed:true,openingAmount:Number(old.opening_amount)};}
 const gl=(await client.query('SELECT posting_enabled FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0];
 if(gl?.posting_enabled)throw Error('Accounting already active. An audited adjustment is required.');
 if(!(await client.query('SELECT id FROM suppliers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,d.supplier_id])).rowCount)throw Error('Supplier not found in this branch.');
 if((await client.query('SELECT 1 FROM purchase_orders WHERE shop_id=$1 AND supplier_id=$2 AND lower(po_number)=lower($3)',[shopId,d.supplier_id,d.bill_number])).rowCount)throw Error('Bill reference already exists in purchases.');
 if((await client.query(`SELECT 1 FROM supplier_payments p WHERE p.shop_id=$1 AND p.supplier_id=$2 AND NOT EXISTS(SELECT 1 FROM ars_historical_payable_payments hp WHERE hp.shop_id=p.shop_id AND hp.payment_id=p.id) AND (p.purchase_order_id IS NULL OR NOT EXISTS(SELECT 1 FROM purchase_orders o WHERE o.shop_id=p.shop_id AND o.id=p.purchase_order_id AND o.supplier_id=p.supplier_id)) LIMIT 1`,[shopId,d.supplier_id])).rowCount)throw Error('Unmatched supplier payments require reconciliation before activation.');
 const amount=(Math.round(Number(d.original_amount)*100)-Math.round(Number(d.previously_paid)*100))/100;
 if(!validMoney(amount)||amount<=0)throw Error('Invalid opening amount.');
 await client.query('INSERT INTO ars_historical_payable_activations(shop_id,id,supplier_id,opening_amount,evidence,activated_by) VALUES($1,$2,$3,$4,$5,$6)',[shopId,id,d.supplier_id,amount,evidence,actor]);
 await client.query('COMMIT');return {id,replayed:false,openingAmount:amount};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

export async function listHistoricalSupplierPayments(db:Pool,shopId:string,billId:string){
 const r=await db.query(`SELECT p.id,p.amount,p.date::text AS day,p.payment_method,p.note,h.balance_after FROM ars_historical_payable_payments h JOIN supplier_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id WHERE h.shop_id=$1 AND h.bill_id=$2 ORDER BY p.date DESC,p.id DESC`,[shopId,billId]);
 return r.rows.map(x=>({...x,amount:Number(x.amount),balance_after:Number(x.balance_after)}));
}
export async function settleHistoricalPayable(db:Pool,shopId:string,actor:string,billId:string,input:any,queueSupplierEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;supplierName:string;date:string;amount:number;method?:string})=>Promise<unknown>){
 const {requestId,amount,date,method,accountId}=input||{},note=typeof input?.note==='string'?input.note.trim():'';
 if(!shopId||!actor||!/^[-a-zA-Z0-9_]{1,100}$/.test(billId)||typeof requestId!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(requestId)||!validMoney(amount)||amount<=0||!validDay(date)||!['Cash','Bank Transfer'].includes(method)||typeof accountId!=='string'||!accountId||accountId.length>200||note.length>500)throw Error('Invalid historical supplier settlement.');
 const id='historical-supplier-'+shopId+'-'+requestId;
 const client=await db.connect();
 try{
 await client.query('BEGIN');
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
 const prior=(await client.query(`SELECT p.*,p.date::text AS day,h.bill_id,h.balance_after,m.account_id FROM supplier_payments p JOIN ars_historical_payable_payments h ON h.shop_id=p.shop_id AND h.payment_id=p.id JOIN ars_financial_movements m ON m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Supplier Payment' WHERE p.shop_id=$1 AND p.id=$2`,[shopId,id])).rows[0];
 if(prior){if(prior.bill_id!==billId||Number(prior.amount)!==amount||prior.day!==date||prior.payment_method!==method||prior.account_id!==accountId||prior.created_by!==actor||(prior.note||'')!==note)throw Error('Settlement request already used.');await client.query('COMMIT');return {id,replayed:true,receipt:{balanceAfter:Number(prior.balance_after)}};}
 const config=(await client.query('SELECT posting_enabled FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0];
 if(config?.posting_enabled)throw Error('Historical supplier settlement after accounting cutover requires a verified opening journal.');
 const a=(await client.query(`SELECT a.*,(a.activated_at AT TIME ZONE 'Asia/Colombo')::date::text AS activation_day FROM ars_historical_payable_activations a WHERE a.shop_id=$1 AND a.id=$2 FOR UPDATE`,[shopId,billId])).rows[0];
 if(!a)throw Error('Historical supplier bill is not active.');
 const today=(await client.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
 if(date<a.activation_day||date>today)throw Error('Invalid settlement date.');
 const supplier=(await client.query('SELECT name,company_name FROM suppliers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,a.supplier_id])).rows[0];
 if(!supplier)throw Error('Supplier not found in this branch.');
 const paid=(await client.query('SELECT COALESCE(SUM(p.amount),0) AS paid FROM ars_historical_payable_payments h JOIN supplier_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id WHERE h.shop_id=$1 AND h.bill_id=$2',[shopId,billId])).rows[0];
 const remaining=Math.round(Number(a.opening_amount)*100)-Math.round(Number(paid.paid)*100)-Math.round(amount*100);
 if(remaining<0)throw Error('Payment exceeds historical outstanding balance.');
 const reserved=(await client.query("SELECT COALESCE(SUM(amount),0) AS total FROM ars_supplier_cheques WHERE shop_id=$1 AND historical_bill_id=$2 AND status='Issued'",[shopId,billId])).rows[0];
 if(remaining<Math.round(Number(reserved.total)*100))throw Error('Payment conflicts with issued historical cheques.');
 const account=(await client.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active FOR UPDATE',[shopId,accountId])).rows[0];
 if(!account||account.kind!==(method==='Cash'?'Office Cash':'Bank'))throw Error('Select an active matching payment account.');
 const funds=(await client.query(`SELECT (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2)-(SELECT COALESCE(SUM(amount),0) FROM ars_supplier_cheques WHERE shop_id=$1 AND bank_account_id=$2 AND status='Issued') >= $3::numeric AS sufficient`,[shopId,accountId,amount])).rows[0];
 if(!funds?.sufficient)throw Error('Insufficient recorded funds for supplier payment.');
 await client.query('INSERT INTO supplier_payments(id,shop_id,supplier_id,supplier_name,purchase_order_id,amount,payment_method,date,note,created_by) VALUES($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9)',[id,shopId,a.supplier_id,supplier.company_name||supplier.name,amount,method,date,note||null,actor]);
 await client.query('INSERT INTO ars_historical_payable_payments(shop_id,bill_id,payment_id,balance_after) VALUES($1,$2,$3,$4)',[shopId,billId,id,remaining/100]);
 await client.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,-$4::numeric,'Supplier Payment',$5,$6,$7,$8)",['supplier-out-'+id,shopId,accountId,amount,id,actor,date,note||null]);
 if(queueSupplierEmail)await queueSupplierEmail(client,{kind:'supplier-payment',id,shopId,reference:billId,supplierName:supplier.company_name||supplier.name,date,amount,method});
 await client.query('COMMIT');return {id,replayed:false,receipt:{balanceAfter:remaining/100}};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
