// Dell TEST held-record review. No recipient, message, attachment or account
// secret is selected. Do not call a worker, change the queue or retry a send.
import {createHash} from 'node:crypto';
import {systemEventSource} from '../backend/services/systemNotificationEvents.mjs';

// Check delivery state separately from source identity. The invoice_id column
// in the owner queue is a polymorphic source key, unlike customer invoice jobs.
const mailStateSql=`SELECT
 EXISTS(SELECT 1 FROM public.ars_business_email_outbox
   WHERE (state IN ('queued','accepted','blocked')) IS NOT TRUE) AS owner_pending,
 EXISTS(SELECT 1 FROM public.ars_customer_email_attempts
   WHERE state IS DISTINCT FROM 'accepted') AS customer_pending,
 EXISTS(SELECT 1 FROM public.ars_customer_email_attempts a WHERE NOT EXISTS
   (SELECT 1 FROM public.ars_customer_email_outbox o WHERE o.id=a.job_id AND o.shop_id=a.shop_id)) AS orphan_attempt,
 EXISTS(SELECT 1 FROM public.ars_customer_email_outbox o WHERE o.kind='invoice'
   AND NOT EXISTS(SELECT 1 FROM public.sales_transactions t
     WHERE t.id=o.source_id AND t.customer_id=o.customer_id AND t.shop_id=o.shop_id)) AS orphan_customer_invoice`;

const ownerSourceSql=`SELECT o.id,o.invoice_id AS source,o.shop_id AS shop,
 o.snapshot->'schema' AS schema,
 CASE WHEN jsonb_typeof(o.snapshot)='object'
 THEN (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(o.snapshot) AS fields(k)) END AS fields,
 (o.snapshot#>>'{invoice,id}'=o.invoice_id AND o.snapshot#>>'{invoice,shopId}'=o.shop_id
   AND EXISTS(SELECT 1 FROM public.sales_transactions t WHERE t.id=o.invoice_id AND t.shop_id=o.shop_id
              AND t.invoice_number=o.snapshot#>>'{invoice,invoiceNumber}')) AS linked,
 (jsonb_typeof(o.snapshot->'name')='string' AND length(btrim(o.snapshot->>'name')) BETWEEN 1 AND 160
   AND o.id='welcome-owner:'||o.owner_revision::text) AS welcome,
 o.snapshot#>'{digest,salesDay}' AS day,
 o.snapshot#>'{event,kind}' AS kind,o.snapshot#>'{event,id}' AS event_id,
 o.snapshot#>'{event,shopId}' AS event_shop,
 CASE WHEN o.snapshot->'schema'='5'::jsonb THEN o.snapshot->'event' END AS system_event
 FROM public.ars_business_email_outbox o`;

function ownerProblem(row){
 const {schema,id,shop,source,fields,kind,event_id,event_shop,day}=row;
 if(!shop||!source||!Array.isArray(fields))return 'EMAIL-OWNER-SOURCE';
 const keys=fields.slice().sort().join(',');
 if(schema===1){
  return keys==='invoice,schema,shopName'&&id==='invoice-owner:'+source&&row.linked===true
   ?null:'EMAIL-OWNER-INVOICE';
 }
 if(schema===2&&keys==='event,schema,shopName'&&id==='event-owner:'+source&&event_shop===shop&&
    ['customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created'].includes(kind)&&
    typeof event_id==='string'&&event_id.length>0&&source===kind+':'+event_id)return null;
 if(schema===3&&keys==='digest,schema,shopName'&&id==='digest-owner:'+source&&typeof day==='string'&&
    /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day&&
    source==='daily-summary:'+createHash('sha256').update(JSON.stringify([shop,day])).digest('hex'))return null;
 if(schema===4&&keys==='name,schema'&&shop==='owner-account'&&source==='registration-welcome'&&row.welcome===true)return null;
 if(schema===5&&keys==='event,schema'&&shop==='owner-system'&&id==='system-owner:'+source){
  try{if(systemEventSource(row.system_event)===source)return null;}catch{/* unknown or malformed notice */}
 }
 return 'EMAIL-OWNER-SOURCE';
}

export async function heldMailProblem(client){
 const {rows}=await client.query(mailStateSql);
 if(rows.length!==1)return 'EMAIL-REVIEW';
 const state=rows[0];
 if(state.owner_pending!==false)return 'EMAIL-OWNER-STATE';
 if(state.customer_pending!==false)return 'EMAIL-CUSTOMER-STATE';
 if(state.orphan_attempt!==false)return 'EMAIL-ATTEMPT-LINK';
 if(state.orphan_customer_invoice!==false)return 'EMAIL-CUSTOMER-INVOICE';
 const owners=await client.query(ownerSourceSql);
 for(const row of owners.rows){
  const issue=ownerProblem(row);
  if(issue)return issue;
 }
 return null;
}
