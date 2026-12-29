// Customer communications are independent of the verified business-owner outbox.
// Records administrator-reviewed consent evidence only. No provider, OTP, scheduler or sending.
import {randomUUID} from 'node:crypto';
import {validNotificationEmail} from './businessEmail.mjs';
export const customerEmailKinds=Object.freeze(['registration','invoice','quotation','payment-receipt','cheque-status','upcoming-reminder','due-reminder','overdue-reminder','settled-account','monthly-statement','sales-return']);
const intervals=new Set([3,7,14,30]);
const clean=value=>typeof value==='string'?value.trim():'';
export function parseCustomerEmailPreferences(input){
 const {enabled,kinds,overdueDays,reviewedEmail}=input||{},evidence=clean(input?.evidence);
 if(!input||typeof enabled!=='boolean'||!Array.isArray(kinds)||kinds.length>customerEmailKinds.length||new Set(kinds).size!==kinds.length||kinds.some(k=>!customerEmailKinds.includes(k))||!intervals.has(overdueDays)||!evidence||evidence.length>500)throw Error('Invalid customer email preferences.');
 if(enabled&&(!kinds.length||!validNotificationEmail(reviewedEmail)||input.reviewed!==true))throw Error('Review the customer email address and permission before enabling.');
 return {enabled,kinds:enabled?customerEmailKinds.filter(k=>kinds.includes(k)):[],overdueDays,evidence,reviewedEmail:enabled?reviewedEmail:''};
}
export async function initCustomerEmailPreferences(db){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_customer_email_preferences(
 shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,customer_created_at TIMESTAMPTZ NOT NULL,email TEXT NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT FALSE,kinds JSONB NOT NULL CHECK(jsonb_typeof(kinds)='array'),
 overdue_days INTEGER NOT NULL CHECK(overdue_days IN (3,7,14,30)),revision UUID NOT NULL,
 evidence TEXT NOT NULL,actor TEXT NOT NULL,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(shop_id,customer_id));
 ALTER TABLE ars_customer_email_preferences
 ADD COLUMN IF NOT EXISTS link_owner UUID, ADD COLUMN IF NOT EXISTS link_challenge UUID,
 ADD COLUMN IF NOT EXISTS link_state TEXT, ADD COLUMN IF NOT EXISTS link_next TIMESTAMPTZ,
 ADD COLUMN IF NOT EXISTS link_started TIMESTAMPTZ;
 CREATE TABLE IF NOT EXISTS ars_customer_email_preference_events(
 revision UUID PRIMARY KEY,shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,customer_created_at TIMESTAMPTZ NOT NULL,
 email TEXT NOT NULL,enabled BOOLEAN NOT NULL,kinds JSONB NOT NULL CHECK(jsonb_typeof(kinds)='array'),
 overdue_days INTEGER NOT NULL,evidence TEXT NOT NULL,actor TEXT NOT NULL,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());`);
}
const eligible=(customerId)=>typeof customerId==='string'&&customerId.length>0&&customerId.length<=200&&customerId!=='cust-walkin';
export async function readCustomerEmailPreferences(db,shopId,customerId){
 if(!eligible(customerId))throw Error('Select a named customer.');
 const row=(await db.query(`SELECT c.email,p.revision,p.enabled,p.kinds,p.overdue_days,p.changed_at,p.link_state,
 (p.customer_created_at=c.created_at AND p.email=c.email) AS current_review
 FROM customers c LEFT JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id
 WHERE c.shop_id=$1 AND c.id=$2`,[shopId,customerId])).rows[0];
 if(!row)throw Error('Customer not found.');
 const enabled=row.enabled===true&&row.current_review===true&&validNotificationEmail(row.email);
 return {email:row.email||'',enabled,...(row.current_review&&row.link_state?{invoiceLink:row.link_state}:{}),kinds:enabled?row.kinds:[],overdueDays:row.overdue_days||7,reviewStatus:enabled?'administrator-reviewed':row.revision?'review-required':'not-reviewed',deliveryAvailable:false,revision:row.revision||null};
}
export async function saveCustomerEmailPreferences(db,shopId,customerId,actor,input,retainRevocation){
 if(!eligible(customerId)||!shopId||!actor)throw Error('Select a named customer.');
 const p=parseCustomerEmailPreferences(input);
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  const customer=(await c.query('SELECT email,created_at::text AS incarnation FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
  if(!customer)throw Error('Customer not found.');
  if(p.enabled&&(!validNotificationEmail(customer.email)||customer.email!==p.reviewedEmail))throw Error('Customer email changed. Review the current address.');
  if(Object.hasOwn(input,'expectedRevision')||typeof retainRevocation==='function'){
   const previous=(await c.query('SELECT revision,enabled,email,customer_created_at::text AS incarnation,kinds,overdue_days,evidence FROM ars_customer_email_preferences WHERE shop_id=$1 AND customer_id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
   if(Object.hasOwn(input,'expectedRevision')&&(previous?.revision||null)!==input.expectedRevision)throw Error('Customer email preferences changed. Reload and review again.');
   // An identical save is not a withdrawal. Check under both locks before
   // writing any irreversible evidence outside the database transaction.
   // Never restore a revoked grant or infer authorization from this row.
   if(previous?.revision && previous.revision===input.expectedRevision &&
      p.enabled && previous.enabled===true && previous.email===customer.email &&
      previous.incarnation===customer.incarnation && previous.overdue_days===p.overdueDays &&
      previous.evidence===p.evidence && JSON.stringify(previous.kinds)===JSON.stringify(p.kinds)){
    await c.query('COMMIT');
    return {email:customer.email,enabled:true,kinds:p.kinds,overdueDays:p.overdueDays,
     reviewStatus:'administrator-reviewed',deliveryAvailable:false,revision:previous.revision};
   }
   if(previous?.revision&&typeof retainRevocation==='function')await retainRevocation({shopId,customerId,preferenceRevision:previous.revision});
  }
  const revision=randomUUID(),args=[shopId,customerId,customer.incarnation,customer.email||'',p.enabled,JSON.stringify(p.kinds),p.overdueDays,revision,p.evidence,actor];
  await c.query(`INSERT INTO ars_customer_email_preferences(shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,revision,evidence,actor)
  VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10) ON CONFLICT(shop_id,customer_id) DO UPDATE SET
  link_state=NULL,link_owner=NULL,link_challenge=NULL,link_next=NULL,link_started=NULL,customer_created_at=EXCLUDED.customer_created_at,email=EXCLUDED.email,enabled=EXCLUDED.enabled,kinds=EXCLUDED.kinds,overdue_days=EXCLUDED.overdue_days,revision=EXCLUDED.revision,evidence=EXCLUDED.evidence,actor=EXCLUDED.actor,changed_at=NOW()`,args);
  await c.query('INSERT INTO ars_customer_email_preference_events(shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,revision,evidence,actor) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)',args);
  await c.query('COMMIT');
  return {email:customer.email||'',enabled:p.enabled,kinds:p.kinds,overdueDays:p.overdueDays,reviewStatus:p.enabled?'administrator-reviewed':'review-required',deliveryAvailable:false,revision};
 }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
}
// Called inside the same locked customer contact transaction. Even a later
// change back to the old address does not restore the previous permission.
export async function invalidateChangedCustomerEmail(client,shopId,customerId,email,actor,retainRevocation){
 if(typeof retainRevocation==='function'){
  const previous=(await client.query("SELECT revision FROM ars_customer_email_preferences WHERE shop_id=$1 AND customer_id=$2 AND email IS DISTINCT FROM COALESCE($3,'') FOR UPDATE",[shopId,customerId,email])).rows[0];
  if(previous?.revision)await retainRevocation({shopId,customerId,preferenceRevision:previous.revision});
 }
 const revision=randomUUID();
 await client.query(`WITH revoked AS (
 UPDATE ars_customer_email_preferences SET enabled=FALSE,link_state=NULL,link_owner=NULL,link_challenge=NULL,link_next=NULL,link_started=NULL,kinds='[]'::jsonb,revision=$4,
 evidence='Customer email address changed; new review required.',actor=$5,changed_at=NOW()
 WHERE shop_id=$1 AND customer_id=$2 AND (enabled OR link_state IS NOT NULL) AND email IS DISTINCT FROM COALESCE($3,'')
 RETURNING *
 ) INSERT INTO ars_customer_email_preference_events(revision,shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,evidence,actor)
 SELECT revision,shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,evidence,actor FROM revoked`,[shopId,customerId,email,revision,actor]);
}
