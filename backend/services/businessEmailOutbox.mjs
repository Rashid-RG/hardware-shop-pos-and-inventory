// Durable owner notifications. No external network operation belongs in checkout.
// Only an explicitly verified, enabled owner binding can produce a recipient.
// A restored backup may contain old sending records: never blindly retry them.
import {randomUUID,createHash} from 'node:crypto';
import {validNotificationEmail} from './businessEmail.mjs';
import {systemEventSource,systemScope} from './systemNotificationEvents.mjs';

export async function initBusinessEmailOutbox(db){
 await db.query("CREATE TABLE IF NOT EXISTS ars_business_email_owner (id TEXT PRIMARY KEY CHECK(id='owner'), user_id TEXT NOT NULL, user_created_at TIMESTAMPTZ NOT NULL, email TEXT NOT NULL, verified_at TIMESTAMPTZ NOT NULL, enabled BOOLEAN NOT NULL DEFAULT FALSE, revision UUID NOT NULL)");
 await db.query("ALTER TABLE ars_business_email_owner ADD COLUMN IF NOT EXISTS transport TEXT NOT NULL DEFAULT 'smtp' CHECK(transport IN ('smtp','managed'))");
 await db.query("CREATE TABLE IF NOT EXISTS ars_business_email_verification (id TEXT PRIMARY KEY CHECK(id='owner'), user_id TEXT NOT NULL, user_created_at TIMESTAMPTZ NOT NULL, email TEXT NOT NULL, auth_revision TEXT NOT NULL, challenge_id UUID NOT NULL, digest TEXT NOT NULL, requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0))");
 await db.query("CREATE TABLE IF NOT EXISTS ars_business_email_outbox (id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, shop_id TEXT NOT NULL, owner_revision UUID NOT NULL, recipient TEXT NOT NULL, snapshot JSONB NOT NULL, state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','preparing','sending','accepted','uncertain','blocked')), attempt_id UUID, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0), next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), accepted_at TIMESTAMPTZ, UNIQUE(invoice_id,owner_revision))");
}
// No foreign keys: legacy normalized state saves can truncate users and sales.
// Match the live account incarnation and current role before each operation.
const ownerJoin="o.id='owner' AND o.enabled AND u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin'";
export async function enqueueInvoiceOwnerEmail(client,invoice,shopName){
 if(!invoice?.id||!invoice.shopId||!invoice.invoiceNumber)throw Error('Missing committed invoice identity.');
 const owner=await client.query("SELECT o.email,o.revision FROM ars_business_email_owner o JOIN users u ON "+ownerJoin+" FOR SHARE OF o,u");
 if(!owner.rows.length)return false;
 const record=owner.rows[0];
 if(!validNotificationEmail(record.email))return false;
 // Snapshot the finalized invoice, not arbitrary client-provided recipients.
 // Later rendering must use this snapshot, not mutable customer details.
 const snapshot=JSON.stringify({schema:1,invoice,shopName:String(shopName||'ARS Distributors')});
 await client.query("INSERT INTO ars_business_email_outbox(id,invoice_id,shop_id,owner_revision,recipient,snapshot) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING",
 ['invoice-owner:'+invoice.id,invoice.id,invoice.shopId,record.revision,record.email,snapshot]);
 return true;
}
// invoice_id is the existing outbox's unique source key. Non-invoice
// notifications use disjoint prefixes, never a synthetic sales transaction.
export async function enqueueBusinessOwnerEvent(client,event,shopName){
 if(!event||!['customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created'].includes(event.kind)||!event.id||!event.shopId||!event.reference||!Number.isFinite(event.amount)||event.amount<0)throw Error('Invalid business notification source.');
 const supplierEvent=['supplier-payment','purchase-order-created'].includes(event.kind);
 if(supplierEvent&&(typeof event.supplierName!=='string'||!event.supplierName.trim()||(event.kind==='supplier-payment'&&(event.amount<=0||!['Cash','Bank Transfer','Cheque'].includes(event.method)))))throw Error('Invalid supplier notification source.');
 const eventId=supplierEvent?createHash('sha256').update(JSON.stringify([event.shopId,event.id])).digest('hex'):event.id;
 const source=event.kind+':'+eventId;
 const owner=await client.query("SELECT o.email,o.revision FROM ars_business_email_owner o JOIN users u ON "+ownerJoin+" FOR SHARE OF o,u");
 if(!owner.rows.length||!validNotificationEmail(owner.rows[0].email))return false;
 const record=owner.rows[0];
 // Strictly whitelist business fields; no cheque numbers, notes, credentials,
 // account identifiers or customer contact details are copied into these jobs.
 const snapshot=JSON.stringify({schema:2,shopName:String(shopName||'ARS Distributors'),event:{kind:event.kind,id:eventId,shopId:event.shopId,reference:event.reference,...(supplierEvent?{supplierName:event.supplierName}:{customerName:event.customerName}),date:event.date,amount:event.amount,...(event.kind==='customer-payment'?{method:event.method,invoiceNumber:event.invoiceNumber,balanceAfter:event.balanceAfter}:event.kind==='partial-sales-return'?{invoiceNumber:event.invoiceNumber,receivableReduction:event.receivableReduction}:event.kind==='supplier-payment'?{method:event.method}:{})}});
 await client.query("INSERT INTO ars_business_email_outbox(id,invoice_id,shop_id,owner_revision,recipient,snapshot) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING",
 ['event-owner:'+source,source,event.shopId,record.revision,record.email,snapshot]);
 return true;
}
export function dailyDigestSource(shopId,day){
 return 'daily-summary:'+createHash('sha256').update(JSON.stringify([shopId,day])).digest('hex');
}
export async function enqueueDailyBusinessDigest(client,shopId,shopName,digest){
 const source=dailyDigestSource(shopId,digest.salesDay);
 const owner=await client.query("SELECT o.email,o.revision FROM ars_business_email_owner o JOIN users u ON "+ownerJoin+" FOR SHARE OF o,u");
 if(!owner.rows.length||!validNotificationEmail(owner.rows[0].email))return false;
 const record=owner.rows[0];
 const result=await client.query("INSERT INTO ars_business_email_outbox(id,invoice_id,shop_id,owner_revision,recipient,snapshot) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING RETURNING id",['digest-owner:'+source,source,shopId,record.revision,record.email,JSON.stringify({schema:3,shopName,digest})]);
 return result.rowCount===1;
}
// SMTP-only until the managed relay has an independently approved system-event
// contract. Source keys are stable across restarts and owner revisions.
export async function enqueueSystemNotification(client,event){
 const source=systemEventSource(event);
 const owner=await client.query("SELECT o.email,o.revision FROM ars_business_email_owner o JOIN users u ON "+ownerJoin+" WHERE o.transport='smtp' AND o.verified_at IS NOT NULL FOR SHARE OF o,u");
 if(!owner.rows.length||!validNotificationEmail(owner.rows[0].email))return false;
 const record=owner.rows[0];
 const result=await client.query("INSERT INTO ars_business_email_outbox(id,invoice_id,shop_id,owner_revision,recipient,snapshot) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING RETURNING id",['system-owner:'+source,source,systemScope,record.revision,record.email,JSON.stringify({schema:5,event})]);
 return result.rowCount===1;
}
// Owner-scoped (not branch-scoped) welcome event. Called only in the
// fresh managed owner publication transaction. Never backfill on restart.
export const managedWelcomeSource='registration-welcome';
export const managedWelcomeScope='owner-account';
export async function enqueueManagedWelcome(client,owner,name){
 if(!owner?.revision||!validNotificationEmail(owner.email))throw Error('Managed welcome owner required.');
 const safeName=String(name||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,160)||'Business Owner';
 const result=await client.query("INSERT INTO ars_business_email_outbox(id,invoice_id,shop_id,owner_revision,recipient,snapshot) SELECT $1,$2,$3,o.revision,o.email,$4::jsonb FROM ars_business_email_owner o JOIN users u ON "+ownerJoin+" WHERE o.transport='managed' AND o.revision=$5 AND o.email=$6 ON CONFLICT DO NOTHING RETURNING id",['welcome-owner:'+owner.revision,managedWelcomeSource,managedWelcomeScope,JSON.stringify({schema:4,name:safeName}),owner.revision,owner.email]);
 return result.rowCount===1;
}
// Claim only work whose owner binding remains active. No resend of uncertain
// provider submissions, including jobs stranded by a crash or backup restore.
const noticeFilter=" AND EXISTS(SELECT 1 FROM ars_owner_notice_choice c WHERE c.owner_revision=j.owner_revision AND c.enabled AND c.epoch=$2 AND NOT EXISTS(SELECT 1 FROM ars_owner_notice_held h WHERE h.id=j.id) AND c.cluster_id=(SELECT system_identifier::text FROM pg_control_system()) AND c.database_id=(SELECT oid FROM pg_database WHERE datname=current_database()) AND o.transport='managed' AND o.verified_at IS NOT NULL AND j.created_at>c.start_at AND j.invoice_id<>'registration-welcome' AND j.snapshot->>'schema' IN ('1','2','3'))";
export async function claimInvoiceEmail(db,noticeEpoch=null){
 // With a TEST owner consent, only jobs created after this exact authorization
 // are eligible. Earlier queued items stay intact for review, including after re-enabling.
 const scoped=noticeEpoch!==null;
 const filter=scoped?noticeFilter:'';
 const attempt=randomUUID();
 const result=await db.query("WITH candidate AS (SELECT j.id FROM ars_business_email_outbox j JOIN ars_business_email_owner o ON o.revision=j.owner_revision AND o.email=j.recipient JOIN users u ON "+ownerJoin+" WHERE j.state='queued' AND j.next_attempt_at<=NOW()"+filter+" ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED) UPDATE ars_business_email_outbox j SET state='preparing',attempt_id=$1,attempts=attempts+1,updated_at=NOW() FROM candidate WHERE j.id=candidate.id RETURNING j.id,j.invoice_id,j.shop_id,j.owner_revision,j.recipient,j.snapshot,j.attempt_id,j.attempts",scoped?[attempt,noticeEpoch]:[attempt]);
 return result.rows[0]||null;
}
export async function beginInvoiceEmailSend(db,job,noticeEpoch=null){
 const filter=noticeEpoch===null?'':noticeFilter.replace('c.epoch=$2','c.epoch=$3');
 // Commit the send-intent before any network call. Check the owner again.
 const result=await db.query("UPDATE ars_business_email_outbox j SET state='sending',updated_at=NOW() FROM ars_business_email_owner o,users u WHERE j.id=$1 AND j.attempt_id=$2 AND j.state='preparing' AND o.revision=j.owner_revision AND o.email=j.recipient AND "+ownerJoin+filter+" RETURNING j.id",noticeEpoch===null?[job.id,job.attempt_id]:[job.id,job.attempt_id,noticeEpoch]);
 return result.rowCount===1;
}
export async function settleInvoiceEmail(db,job,outcome){
 const transitions={accepted:['sending','accepted'],uncertain:['sending','uncertain'],retry:['preparing','queued'],blocked:['preparing','blocked']};
 if(!Object.hasOwn(transitions,outcome))throw Error('Invalid mail outcome.');
 const [before,after]=transitions[outcome];
 // A retry is allowed only before provider submission, with bounded backoff.
 const result=await db.query("UPDATE ars_business_email_outbox SET state=$3,updated_at=NOW(),accepted_at=CASE WHEN $3='accepted' THEN NOW() ELSE accepted_at END,next_attempt_at=CASE WHEN $3='queued' THEN NOW()+LEAST(3600,60*power(2,LEAST(attempts,6))) * INTERVAL '1 second' ELSE next_attempt_at END WHERE id=$1 AND attempt_id=$2 AND state=$4 RETURNING id",[job.id,job.attempt_id,after,before]);
 return result.rowCount===1;
}
// Recovery is explicit and only valid when no worker is still active.
// Preparing means no send intent was committed. Sending means unknowable.
export async function recoverInterruptedEmailJobs(db){
 await db.query("UPDATE ars_business_email_outbox SET state=CASE WHEN state='sending' THEN 'uncertain' ELSE 'queued' END,updated_at=NOW(),attempt_id=NULL WHERE state IN ('preparing','sending')");
}

// Keep historical rows and their states. Only jobs that might be submitted
// again become uncertain; never rewrite accepted/blocked history.
export async function quarantinePreviousOwnerJobs(client){
 const result=await client.query("UPDATE ars_business_email_outbox SET state='uncertain',attempt_id=NULL,updated_at=NOW() WHERE state IN ('queued','preparing','sending')");
 return result.rowCount;
}
