import {customerConsentKey} from './customer-revocation.mjs';
import {isCustomerNotificationKind} from './customer-notification-policy.mjs';
const reminders=new Set(['customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder']);
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const nowSeconds=()=>Math.floor(Date.now()/1000);
const colomboDay=ms=>new Date(ms+19800000).toISOString().slice(0,10);
const statementPeriod=ms=>{const to=new Date(Date.parse(colomboDay(ms).slice(0,7)+'-01')-86400000).toISOString().slice(0,10);return {from:to.slice(0,7)+'-01',to,month:to.slice(0,7)};};
const reminderKey=(owner,b,source)=>sha(['ARS customer daily reminder v1',owner,b.shopId,b.customerId,source]);
export async function reserveCustomerFinancialDelivery(db,auth,b,kind,source,recipient,globalLimit,settlementDay){
 if(!isCustomerNotificationKind(kind))return null;
 if(!Number.isSafeInteger(globalLimit)||globalLimit<1||globalLimit>100000)return null;
 const now=nowSeconds(),day=Math.floor(now/86400),attemptId=crypto.randomUUID();
 // Do not include mutable customer/address/revision in invoice/payment identity.
 const isReminder=reminders.has(kind);
 if(isReminder&&source!==colomboDay(now*1000))return null;
 if(kind==='customer-settled-account'&&settlementDay!==colomboDay(now*1000))return null;
 if(kind==='customer-monthly-statement'&&source!==statementPeriod(now*1000).month)return null;
 const eventKey=kind==='customer-monthly-statement'?await sha(['ARS customer monthly statement v1',auth.ownerId,b.shopId,b.customerId,source]):isReminder?await reminderKey(auth.ownerId,b,source):await sha(['ARS customer financial event v1',auth.ownerId,b.shopId,kind,source]);
 // Check every prior day in the largest supported interval. The hosted policy
 // is independent of POS backups; reserved/uncertain attempts count too.
 const prior=kind==='customer-overdue-reminder'?await Promise.all(Array.from({length:29},(_,i)=>reminderKey(auth.ownerId,b,new Date(Date.parse(source)-(i+1)*86400000).toISOString().slice(0,10)))):[];
 const cooldown=kind==='customer-overdue-reminder'?" AND NOT EXISTS(SELECT 1 FROM mail_delivery_ledger h JOIN json_each(?) d ON h.event_key=d.value WHERE h.owner_id=o.owner_id AND h.kind='customer-overdue-reminder' AND CAST(d.key AS INTEGER)<COALESCE((SELECT p.overdue_days-1 FROM mail_customer_reminder_policy p WHERE p.owner_id=o.owner_id AND p.shop_id=a.shop_id AND p.customer_id=a.customer_id AND p.preference_revision=a.preference_revision),29))":"";
 const row=await db.prepare("INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state) SELECT o.owner_id,?,i.installation_id,o.revision,?,?,?,?,'reserved' FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision JOIN mail_customer_approvals a ON a.owner_id=o.owner_id AND a.owner_revision=o.revision JOIN mail_customer_financial_grants g ON g.owner_id=a.owner_id AND g.shop_id=a.shop_id AND g.customer_id=a.customer_id AND g.owner_revision=a.owner_revision AND g.preference_revision=a.preference_revision WHERE i.installation_id=? AND i.owner_id=? AND i.owner_revision=? AND i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND i.scope='notifications' AND o.enabled=1 AND o.verified=1 AND a.shop_id=? AND a.customer_id=? AND a.preference_revision=? AND a.email=? AND a.enabled=1 AND a.verified_at IS NOT NULL AND a.challenge_installation_id=i.installation_id AND g.kind=? AND g.enabled=1 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=o.owner_id AND r.consent_key=?) AND (SELECT count(*) FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND quota_day=?)<o.daily_limit AND (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<?"+cooldown+" ON CONFLICT(owner_id,event_key) DO NOTHING RETURNING attempt_id").bind(eventKey,kind,attemptId,day,now,auth.installationId,auth.ownerId,auth.revision,auth.credentialHash,now,b.shopId,b.customerId,b.preferenceRevision,recipient,kind,await customerConsentKey(b),day,day,globalLimit,...(prior.length?[JSON.stringify(prior)]:[])).first();
 return row?.attempt_id===attemptId?{ownerId:auth.ownerId,eventKey,attemptId}:null;
}
