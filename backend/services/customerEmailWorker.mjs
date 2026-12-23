// Queue coordinator; no timers or automatic activation.
// Invoke under a single database-writer lifecycle. An interrupted intent
// is never automatically retried. A separate guard survives database restore.
import {randomUUID} from 'node:crypto';
import {customerEmailQueueSource,reminderKinds} from './customerEmailQueueSource.mjs';
import {returnEmailKinds} from './customerReturnEmailSource.mjs';
const supported=['invoice','refund-payment','fifo-receipt','payment-receipt','registration','quotation','cheque-status','monthly-statement','settled-account',...reminderKinds,...returnEmailKinds];
const keyFields=['id','shopId','customerId','incarnation','kind','sourceId','preferenceRevision'];
const matches=(j,p)=>p&&p.recipient===j.recipient&&keyFields.every(k=>p.job?.[k]===j[k]);
const currentSql="SELECT o.id,o.shop_id AS \"shopId\",o.customer_id AS \"customerId\",o.customer_created_at::text AS incarnation,o.kind,o.source_id AS \"sourceId\",o.preference_revision AS \"preferenceRevision\",o.recipient FROM "+customerEmailQueueSource+" o JOIN customers c ON c.shop_id=o.shop_id AND c.id=o.customer_id AND c.created_at=o.customer_created_at AND c.email=o.recipient JOIN ars_customer_email_preferences p ON p.shop_id=o.shop_id AND p.customer_id=o.customer_id AND p.customer_created_at=o.customer_created_at AND p.revision=o.preference_revision AND p.email=o.recipient AND p.enabled JOIN ars_customer_email_verification v ON v.shop_id=o.shop_id AND v.customer_id=o.customer_id AND v.customer_created_at=o.customer_created_at AND v.preference_revision=o.preference_revision AND v.email=o.recipient AND v.verified_at IS NOT NULL WHERE o.state='held' AND o.kind IN ('invoice','payment-receipt','fifo-receipt','registration','quotation','cheque-status','upcoming-reminder','due-reminder','overdue-reminder','monthly-statement','settled-account','invoice-cancellation','partial-return','refund-payment') AND (o.kind NOT IN ('upcoming-reminder','due-reminder','overdue-reminder') OR o.source_id=(NOW() AT TIME ZONE 'Asia/Colombo')::date::text) AND (o.kind<>'monthly-statement' OR o.source_id=to_char(date_trunc('month',NOW() AT TIME ZONE 'Asia/Colombo')-INTERVAL '1 month','YYYY-MM')) AND p.kinds ? CASE WHEN o.kind='fifo-receipt' THEN 'payment-receipt' WHEN o.kind IN ('invoice-cancellation','partial-return','refund-payment') THEN 'sales-return' ELSE o.kind END AND o.customer_id<>'cust-walkin'";
async function defer(db,j){
 await db.query("INSERT INTO ars_customer_email_preflight(job_id,shop_id,failures,next_attempt_at) VALUES($1,$2,1,NOW()+INTERVAL '1 minute') ON CONFLICT(job_id) DO UPDATE SET failures=LEAST(10,ars_customer_email_preflight.failures+1),next_attempt_at=NOW()+LEAST(60,power(2,ars_customer_email_preflight.failures)) * INTERVAL '1 minute' WHERE ars_customer_email_preflight.shop_id=EXCLUDED.shop_id",[j.id,j.shopId]);
}
async function finish(db,j,attemptId,state){
 await db.query("UPDATE ars_customer_email_attempts SET state=$4,finished_at=NOW() WHERE job_id=$1 AND shop_id=$2 AND attempt_id=$3 AND state='submitting'",[j.id,j.shopId,attemptId,state]);
}
const setupOk=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const unattemptedDue=" AND NOT EXISTS(SELECT 1 FROM ars_customer_email_attempts a WHERE a.job_id=o.id) AND NOT EXISTS(SELECT 1 FROM ars_customer_email_preflight f WHERE f.job_id=o.id AND f.next_attempt_at>NOW())";
// Only a scheduling hint. The worker rechecks the live job and consent
// before rendering, reserving or sending. Never contact the provider here.
export async function productionInvoiceWorkDue(db,setupId){
 if(!setupOk(setupId))return false;
 const result=await db.query("SELECT EXISTS("+currentSql+
  " AND o.kind='invoice' AND starts_with(o.id,$1)"+unattemptedDue+
  ") OR EXISTS(SELECT 1 FROM ars_customer_email_attempts WHERE state='submitting' AND starts_with(job_id,$1)) AS due",
  ['production:'+setupId+':']);
 return result.rows[0]?.due===true;
}
// Call once at a proven exclusive worker startup, not on every tick.
export async function recoverInterruptedCustomerDelivery(db,shopId,productionSetupId=undefined){
 if(productionSetupId!==undefined){
  if(!setupOk(productionSetupId))throw Error('Invalid production queue.');
  return (await db.query("UPDATE ars_customer_email_attempts SET state='uncertain',finished_at=NOW() WHERE shop_id=$1 AND state='submitting' AND starts_with(job_id,$2)",[shopId,'production:'+productionSetupId+':'])).rowCount;
 }
 return (await db.query("UPDATE ars_customer_email_attempts SET state='uncertain',finished_at=NOW() WHERE shop_id=$1 AND state='submitting' AND NOT starts_with(job_id,'production:')",[shopId])).rowCount;
}
export async function runCustomerEmailWorker({db,shop,allowed,prepare,inspect,submit,guard,invoiceOnly=false,productionSetupId=undefined}){
 const production=productionSetupId!==undefined;
 if(production&&(!setupOk(productionSetupId)||invoiceOnly!==true))return 'paused';
 const prefix=production?'production:'+productionSetupId+':':'production:';
 const partition=production?' AND starts_with(o.id,$2)':" AND NOT starts_with(o.id,'production:')";
 if(!shop?.id||typeof allowed!=='function'||typeof prepare!=='function'||typeof inspect!=='function'||typeof submit!=='function'||typeof guard?.reserve!=='function'||typeof guard?.authorizeConsent!=='function'||!allowed())return 'paused';
 const rows=(await db.query(currentSql+partition+(invoiceOnly?" AND o.kind='invoice'":'')+" AND o.shop_id=$1"+unattemptedDue+" ORDER BY o.created_at,o.id LIMIT 1",production?[shop.id,prefix]:[shop.id])).rows;
 const j=rows[0];if(!j)return 'idle';
 if(production? !j.id?.startsWith(prefix) : j.id?.startsWith(prefix))return 'paused';
 if((invoiceOnly&&j.kind!=='invoice')||j.shopId!==shop.id||typeof j.incarnation!=='string'||!j.incarnation||!supported.includes(j.kind))return 'paused';
 let p;
 const stillCurrent=async()=>{
  if(!allowed())return false;
  const row=(await db.query(currentSql+" AND o.shop_id=$1 AND o.id=$2",[j.shopId,j.id])).rows[0];
  return !!row&&row.recipient===j.recipient&&keyFields.every(k=>row[k]===j[k])&&allowed()&&await guard.authorizeConsent(j)===true&&allowed()&&typeof p?.validateSource==='function'&&await p.validateSource(p.transportSnapshot)===true&&allowed()&&await guard.authorizeConsent(j)===true&&allowed();
 };
 try{
  p=await prepare(j);
  if(!matches(j,p)||!p.transportSnapshot||!await stillCurrent()||await inspect(j,p,stillCurrent)!==true){if(allowed())await defer(db,j);return 'retry';}
 }catch{if(allowed())await defer(db,j);return 'retry';}
 if(!await stillCurrent())return 'paused';
 const attemptId=randomUUID();
 // Atomic first intent. Competing workers cannot both obtain this row.
 const insert=await db.query("INSERT INTO ars_customer_email_attempts(job_id,shop_id,attempt_id,state) SELECT q.id,q.\"shopId\",$3,'submitting' FROM ("+currentSql+" AND o.shop_id=$1 AND o.id=$2) q WHERE q.\"preferenceRevision\"=$4 AND q.recipient=$5 AND q.incarnation=$6 ON CONFLICT DO NOTHING RETURNING attempt_id",[j.shopId,j.id,attemptId,j.preferenceRevision,j.recipient,j.incarnation]);
 if(insert.rowCount!==1)return 'held';
 let accepted=false;
 try{
  if(await stillCurrent()&&await guard.reserve(j)===true&&await stillCurrent()){
   accepted=await submit(j,p,stillCurrent)===true;
  }
 }catch{/* Submission outcome may be unknown. Never retry. */}
 if(allowed())await finish(db,j,attemptId,accepted?'accepted':'uncertain');
 return accepted?'accepted':'uncertain';
}
