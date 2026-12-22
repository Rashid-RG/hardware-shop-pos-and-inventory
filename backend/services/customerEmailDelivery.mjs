// Internal customer mailbox verification and invoice notification admission.
// No HTTP routes, provider calls, scheduler, or production activation.
// The caller must supply a separate protected 32-byte HMAC key, never in a POS backup.
import {createHash,createHmac,randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import {validNotificationEmail} from './businessEmail.mjs';
const mailbox=v=>validNotificationEmail(v)&&!/[\x00-\x1f\x7f]/.test(v);
const named=id=>typeof id==='string'&&id.length>0&&id.length<=200&&id!=='cust-walkin';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const validKey=k=>Buffer.isBuffer(k)&&k.length===32;
const digest=(key,scope,code)=>createHmac('sha256',key).update(JSON.stringify(['ARS customer mailbox v1',scope.shopId,scope.customerId,scope.incarnation,scope.email,scope.revision,scope.challengeId,code])).digest('hex');
export async function initCustomerEmailDelivery(db){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_customer_email_verification(
 shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,customer_created_at TIMESTAMPTZ NOT NULL,
 email TEXT NOT NULL,preference_revision UUID NOT NULL,challenge_id UUID NOT NULL UNIQUE,
 digest TEXT,requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),expires_at TIMESTAMPTZ NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),verified_at TIMESTAMPTZ,
 PRIMARY KEY(shop_id,customer_id),CHECK((verified_at IS NULL AND digest IS NOT NULL) OR (verified_at IS NOT NULL AND digest IS NULL)));
 CREATE TABLE IF NOT EXISTS ars_customer_email_outbox(
 id TEXT PRIMARY KEY,shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,customer_created_at TIMESTAMPTZ NOT NULL,
 preference_revision UUID NOT NULL,recipient TEXT NOT NULL,kind TEXT NOT NULL CONSTRAINT ars_customer_email_outbox_kind_check CHECK(kind IN ('invoice','payment-receipt','fifo-receipt','cheque-status','invoice-cancellation','partial-return','registration','quotation','settled-account','refund-payment')),
 source_id TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'held' CHECK(state IN ('held','cancelled')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(shop_id,kind,source_id));
 DO $ars_customer_mail$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='ars_customer_email_outbox'::regclass AND conname='ars_customer_email_outbox_kind_check' AND pg_get_constraintdef(oid) NOT LIKE '%refund-payment%') THEN
 ALTER TABLE ars_customer_email_outbox DROP CONSTRAINT ars_customer_email_outbox_kind_check;
 ALTER TABLE ars_customer_email_outbox ADD CONSTRAINT ars_customer_email_outbox_kind_check CHECK(kind IN ('invoice','payment-receipt','fifo-receipt','cheque-status','invoice-cancellation','partial-return','registration','quotation','settled-account','refund-payment'));
 END IF; END $ars_customer_mail$;
 CREATE TABLE IF NOT EXISTS ars_customer_settlement_email_evidence(
 shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,source_id TEXT NOT NULL,source_kind TEXT NOT NULL CHECK(source_kind IN ('payment','fifo')),
 collection_id TEXT NOT NULL,previous_balance NUMERIC(12,2) NOT NULL CHECK(previous_balance>0),
 collected_amount NUMERIC(12,2) NOT NULL CHECK(collected_amount=previous_balance),
 settled_day DATE NOT NULL,PRIMARY KEY(shop_id,source_id),UNIQUE(shop_id,source_kind,collection_id));
 CREATE TABLE IF NOT EXISTS ars_customer_email_attempts(
 job_id TEXT PRIMARY KEY,shop_id TEXT NOT NULL,attempt_id UUID NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('submitting','accepted','uncertain')),
 started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),finished_at TIMESTAMPTZ,
 CHECK((state='submitting' AND finished_at IS NULL) OR (state<>'submitting' AND finished_at IS NOT NULL)));
 CREATE TABLE IF NOT EXISTS ars_customer_email_preflight(
 job_id TEXT PRIMARY KEY,shop_id TEXT NOT NULL,failures INTEGER NOT NULL CHECK(failures BETWEEN 1 AND 10),
 next_attempt_at TIMESTAMPTZ NOT NULL);
 CREATE INDEX IF NOT EXISTS ars_customer_email_attempt_scope_idx ON ars_customer_email_attempts(shop_id,state);
 CREATE INDEX IF NOT EXISTS ars_customer_email_outbox_scope_idx ON ars_customer_email_outbox(shop_id,customer_id,state);`);
}
// Lock order mirrors customer preference updates. Every access matches current identity,
// exact address, and current consent revision. A disabled or changed address is ineligible.
async function binding(c,shopId,customerId){
 const row=(await c.query('SELECT email,created_at::text AS incarnation FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
 if(!row||!mailbox(row.email))return null;
 const p=(await c.query(`SELECT revision,kinds FROM ars_customer_email_preferences
 WHERE shop_id=$1 AND customer_id=$2 AND enabled AND email=$3 AND customer_created_at=$4::timestamptz FOR UPDATE`,[shopId,customerId,row.email,row.incarnation])).rows[0];
 if(!p||!uuid(p.revision)||!Array.isArray(p.kinds))return null;
 return {shopId,customerId,email:row.email,incarnation:row.incarnation,revision:p.revision,kinds:p.kinds};
}
async function transaction(db,work){
 const c=await db.connect();
 try{await c.query('BEGIN');const result=await work(c);await c.query('COMMIT');return result;}
 catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Internal transport input only: never expose the returned code to an API response,
// log, UI, backup or administrator. Real sender admission remains a separate gate.
export async function issueCustomerMailboxChallenge(db,{shopId,customerId,key}){
 if(!shopId||!named(customerId)||!validKey(key))throw Error('Protected customer verification required.');
 return transaction(db,async c=>{
  const scope=await binding(c,shopId,customerId);
  if(!scope)throw Error('Current customer consent required.');
  const old=(await c.query(`SELECT preference_revision,verified_at,requested_at>NOW()-INTERVAL '5 minutes' AS cooling
   FROM ars_customer_email_verification WHERE shop_id=$1 AND customer_id=$2 FOR UPDATE`,[shopId,customerId])).rows[0];
  if(old?.verified_at&&old.preference_revision===scope.revision)throw Error('Current mailbox already verified.');
  if(old?.cooling)throw Error('Customer verification cooldown active.');
  const challengeId=randomUUID(),code=String(randomInt(0,1000000)).padStart(6,'0');
  const value=digest(key,{...scope,challengeId},code);
  await c.query(`INSERT INTO ars_customer_email_verification(shop_id,customer_id,customer_created_at,email,preference_revision,challenge_id,digest,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,NOW()+INTERVAL '10 minutes') ON CONFLICT(shop_id,customer_id) DO UPDATE SET
   customer_created_at=EXCLUDED.customer_created_at,email=EXCLUDED.email,preference_revision=EXCLUDED.preference_revision,
   challenge_id=EXCLUDED.challenge_id,digest=EXCLUDED.digest,requested_at=NOW(),expires_at=EXCLUDED.expires_at,attempts=0,verified_at=NULL`,
   [shopId,customerId,scope.incarnation,scope.email,scope.revision,challengeId,value]);
  return {challengeId,recipient:scope.email,code};
 });
}
export async function confirmCustomerMailboxChallenge(db,{shopId,customerId,key,challengeId,code}){
 if(!shopId||!named(customerId)||!validKey(key)||!uuid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))return false;
 return transaction(db,async c=>{
  const scope=await binding(c,shopId,customerId);
  if(!scope)return false;
  const row=(await c.query(`SELECT digest FROM ars_customer_email_verification WHERE shop_id=$1 AND customer_id=$2 AND
   customer_created_at=$3::timestamptz AND email=$4 AND preference_revision=$5 AND challenge_id=$6
   AND verified_at IS NULL AND attempts<5 AND expires_at>NOW() FOR UPDATE`,
   [shopId,customerId,scope.incarnation,scope.email,scope.revision,challengeId])).rows[0];
  if(!row||typeof row.digest!=='string'||!(/^[a-f0-9]{64}$/).test(row.digest))return false;
  const matches=timingSafeEqual(Buffer.from(row.digest,'hex'),Buffer.from(digest(key,{...scope,challengeId},code),'hex'));
  if(!matches){await c.query('UPDATE ars_customer_email_verification SET attempts=attempts+1 WHERE shop_id=$1 AND customer_id=$2 AND challenge_id=$3',[shopId,customerId,challengeId]);return false;}
  await c.query('UPDATE ars_customer_email_verification SET verified_at=NOW(),digest=NULL WHERE shop_id=$1 AND customer_id=$2 AND challenge_id=$3',[shopId,customerId,challengeId]);
  return true;
 });
}
// Only trusted posting transactions call these functions. Store source
// references, not financial payloads. Held rows cannot be sent by any worker.
export const customerEmailHeldStaging=()=>process.env.ARS_CUSTOMER_EMAIL_HELD_STAGING==='true';
async function holdCustomerSource(client,{shopId,customerId,sourceId,kind},prefix=''){
 if(!shopId||!named(customerId)||typeof sourceId!=='string'||!sourceId||sourceId.length>200)return false;
 const scope=await binding(client,shopId,customerId);
 const preference={invoice:'invoice','payment-receipt':'payment-receipt','fifo-receipt':'payment-receipt','cheque-status':'cheque-status','invoice-cancellation':'sales-return','partial-return':'sales-return','refund-payment':'sales-return',registration:'registration',quotation:'quotation','settled-account':'settled-account'}[kind];
 if(!scope||!preference||!scope.kinds.includes(preference))return false;
 const verified=(await client.query(`SELECT 1 FROM ars_customer_email_verification WHERE shop_id=$1 AND customer_id=$2
  AND customer_created_at=$3::timestamptz AND email=$4 AND preference_revision=$5 AND verified_at IS NOT NULL FOR SHARE`,
  [shopId,customerId,scope.incarnation,scope.email,scope.revision])).rowCount;
 if(verified!==1)return false;
 const args=[shopId,customerId,sourceId];
 let source;
 if(kind==='invoice')source=await client.query("SELECT 1 FROM sales_transactions WHERE shop_id=$1 AND customer_id=$2 AND id=$3 AND status='Completed'",args);
 else if(kind==='payment-receipt')source=await client.query(`SELECT 1 FROM customer_credit_payments p
 WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.id=$3 AND p.amount>0 AND p.receipt_snapshot IS NOT NULL
 AND EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount)
 AND (p.payment_method IN ('Cash','Bank Transfer') OR (p.payment_method='Cheque' AND EXISTS(
 SELECT 1 FROM ars_customer_cheques q WHERE q.shop_id=p.shop_id AND q.customer_id=p.customer_id AND q.payment_id=p.id AND q.status='Cleared' AND q.amount=p.amount)))`,args);
 else if(kind==='fifo-receipt')source=await client.query(`SELECT 1 FROM ars_fifo_collections f WHERE f.shop_id=$1 AND f.input->>'customerId'=$2 AND f.request_id=$3
 AND jsonb_typeof(f.result->'receipts')='array' AND jsonb_array_length(f.result->'receipts')>0
 AND (f.result->>'total')::numeric>0 AND f.input->>'method' IN ('Cash','Bank Transfer')`,args);
 else if(kind==='cheque-status')source=await client.query(`SELECT 1 FROM ars_customer_cheque_events e JOIN ars_customer_cheques q ON q.shop_id=e.shop_id AND q.id=e.cheque_id
 WHERE e.shop_id=$1 AND q.customer_id=$2 AND e.id=$3
 AND e.next_status IN ('Received','Deposited','Bounced','Returned','Cancelled','Cleared')
 AND (e.next_status<>'Cleared' OR (q.status='Cleared' AND EXISTS(
 SELECT 1 FROM customer_credit_payments p JOIN ars_financial_movements m ON m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Customer Collection' AND m.amount=p.amount
 WHERE p.shop_id=q.shop_id AND p.id=q.payment_id AND p.customer_id=q.customer_id AND p.payment_method='Cheque' AND p.amount=q.amount)))`,args);
 else if(kind==='invoice-cancellation')source=await client.query("SELECT 1 FROM sales_transactions WHERE shop_id=$1 AND customer_id=$2 AND id=$3 AND status='Refunded' AND refunded_at IS NOT NULL",args);
 else if(kind==='refund-payment')source=await client.query("SELECT 1 FROM sales_transactions t WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.id=$3 AND t.status='Refunded' AND t.refunded_at IS NOT NULL AND EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=t.shop_id AND m.movement_kind='Invoice Refund' AND m.amount<0 AND (m.source_id=t.id OR EXISTS(SELECT 1 FROM customer_credit_payments p WHERE p.shop_id=t.shop_id AND p.customer_id=t.customer_id AND p.invoice_id=t.id AND p.id=m.source_id)))",args);
 else if(kind==='partial-return')source=await client.query(`SELECT 1 FROM ars_gl_sales_returns r JOIN sales_transactions t ON t.shop_id=r.shop_id AND t.id=r.invoice_id AND t.customer_id=r.customer_id
 JOIN ars_gl_journals j ON j.shop_id=r.shop_id AND j.id=r.journal_id AND j.source_kind='SalesReturn' AND j.source_id=r.id AND j.posting_date=r.return_date
 WHERE r.shop_id=$1 AND r.customer_id=$2 AND r.id=$3 AND r.receivable_reduction>=0 AND r.customer_credit=0
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id)`,args);
 else if(kind==='registration')source=await client.query('SELECT 1 FROM customers WHERE shop_id=$1 AND id=$2 AND id=$3 AND created_at=$4::timestamptz',[shopId,customerId,sourceId,scope.incarnation]);
 else if(kind==='quotation')source=await client.query("SELECT 1 FROM quotations WHERE shop_id=$1 AND customer_id=$2 AND id=$3 AND status='Sent' AND (valid_until IS NULL OR valid_until >= (NOW() AT TIME ZONE 'Asia/Colombo')::date)",args);
 else if(kind==='settled-account')source=await client.query("SELECT 1 FROM ars_customer_settlement_email_evidence e JOIN customers c ON c.shop_id=e.shop_id AND c.id=e.customer_id WHERE e.shop_id=$1 AND e.customer_id=$2 AND e.source_id=$3 AND c.credit_balance=0",args);
 else return false;
 if(source.rowCount!==1)return false;
 const id=prefix+createHash('sha256').update(JSON.stringify(['customer-'+kind,shopId,sourceId])).digest('hex');
 const result=await client.query(`INSERT INTO ars_customer_email_outbox(id,shop_id,customer_id,customer_created_at,preference_revision,recipient,kind,source_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,[id,shopId,customerId,scope.incarnation,scope.revision,scope.email,kind,sourceId]);
 return result.rowCount===1;
}
// Existing TEST intents keep their unprefixed IDs. The original unique
// shop/kind/source constraint still prevents reclassifying an existing job.
export function holdProductionInvoice(client,{shopId,customerId,invoiceId},setupId){
 if(!uuid(setupId))throw Error('Production installation required.');
 return holdCustomerSource(client,{shopId,customerId,sourceId:invoiceId,kind:'invoice'},'production:'+setupId+':');
}
export const holdCustomerInvoiceEmail=(client,{shopId,customerId,invoiceId})=>holdCustomerSource(client,{shopId,customerId,sourceId:invoiceId,kind:'invoice'});
export const holdCustomerPaymentEmail=(client,{shopId,customerId,paymentId})=>holdCustomerSource(client,{shopId,customerId,sourceId:paymentId,kind:'payment-receipt'});
export const holdCustomerFifoEmail=(client,{shopId,customerId,requestId})=>holdCustomerSource(client,{shopId,customerId,sourceId:requestId,kind:'fifo-receipt'});
export const holdCustomerChequeEmail=(client,{shopId,customerId,eventId})=>holdCustomerSource(client,{shopId,customerId,sourceId:eventId,kind:'cheque-status'});
export const holdCustomerCancellationEmail=(client,{shopId,customerId,invoiceId})=>holdCustomerSource(client,{shopId,customerId,sourceId:invoiceId,kind:'invoice-cancellation'});
export const holdCustomerPartialReturnEmail=(client,{shopId,customerId,returnId})=>holdCustomerSource(client,{shopId,customerId,sourceId:returnId,kind:'partial-return'});
export const holdCustomerRegistrationEmail=(client,{shopId,customerId})=>holdCustomerSource(client,{shopId,customerId,sourceId:customerId,kind:'registration'});
export const holdCustomerQuotationEmail=(client,{shopId,customerId,quotationId})=>holdCustomerSource(client,{shopId,customerId,sourceId:quotationId,kind:'quotation'});
export const holdCustomerSettledEmail=(client,{shopId,customerId,sourceId})=>holdCustomerSource(client,{shopId,customerId,sourceId,kind:'settled-account'});

export const holdCustomerRefundPaymentEmail=(client,{shopId,customerId,invoiceId})=>holdCustomerSource(client,{shopId,customerId,sourceId:invoiceId,kind:'refund-payment'});
