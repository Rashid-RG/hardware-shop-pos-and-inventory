import {invitation} from './invoice-confirmation.mjs';
// Staging mailbox verification. Only reviewed invoice devices may enroll
// an invoice recipient. Existing operator approvals remain separate.
import {authorizeMailInstallation,settleMailDelivery} from './delivery-ledger.mjs';
import {customerConsentKey} from './customer-revocation.mjs';
import {submitManagedProviderMail} from './brevo-provider.mjs';
import {customerMailboxVerificationEmail} from '../../backend/services/businessEmail.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v);
const secretValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const nowSeconds=()=>Math.floor(Date.now()/1000);
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const encode=v=>new TextEncoder().encode(JSON.stringify(v));
const sha=async v=>hex(await crypto.subtle.digest('SHA-256',encode(v)));
const code6=()=>{const n=new Uint32Array(1);do{crypto.getRandomValues(n);}while(n[0]>=4294000000);return String(n[0]%1000000).padStart(6,'0');};
export function validCustomerVerificationInput(body,confirm=false){
 const keys=['shopId','customerId','preferenceRevision',...(Object.hasOwn(body||{},'addressProof')?['addressProof']:[]),...(confirm?['challengeId','code']:[])];
 return !!body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===keys.length&&Object.keys(body).every(k=>keys.includes(k))&&id(body.shopId)&&id(body.customerId)&&body.customerId!=='cust-walkin'&&uuid(body.preferenceRevision)&&(!Object.hasOwn(body,'addressProof')||typeof body.addressProof==='string'&&/^[a-f0-9]{64}$/.test(body.addressProof))&&(!confirm||(uuid(body.challengeId)&&typeof body.code==='string'&&/^\d{6}$/.test(body.code)));
}
async function approval(db,auth,b){
 const row=await db.prepare("SELECT email,challenge_id,challenge_installation_id,verified_at FROM mail_customer_approvals WHERE owner_id=? AND owner_revision=? AND shop_id=? AND customer_id=? AND preference_revision=? AND enabled=1 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=mail_customer_approvals.owner_id AND r.consent_key=?)").bind(auth.ownerId,auth.revision,b.shopId,b.customerId,b.preferenceRevision,await customerConsentKey(b)).first();
 return row&&email(row.email)&&(!b.addressProof||b.addressProof===await sha(['ARS customer address v1',row.email]))?row:null;
}
async function proof(secret,auth,b,recipient,challenge,code,invoice=false){
 const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',k,encode([code.length===64?'ARS invoice permission link v1':invoice?'ARS invoice permission OTP v1':'ARS relay customer OTP v1',auth.ownerId,auth.installationId,auth.revision,b.shopId,b.customerId,b.preferenceRevision,recipient,challenge,code])));
}
// Both customer and owner sends consume the existing shared ledger quota.
async function reserve(db,auth,b,recipient,challenge,globalLimit){
 if(!Number.isSafeInteger(globalLimit)||globalLimit<1||globalLimit>100000)return null;
 const now=nowSeconds(),day=Math.floor(now/86400),attemptId=crypto.randomUUID();
 const eventKey=await sha(['ARS customer verification event v1',auth.ownerId,b.shopId,b.customerId,challenge]);
 const row=await db.prepare("INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state) SELECT o.owner_id,?,i.installation_id,o.revision,'customer-mailbox-verification',?,?,?,'reserved' FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision JOIN mail_customer_approvals a ON a.owner_id=o.owner_id AND a.owner_revision=o.revision WHERE i.installation_id=? AND i.owner_id=? AND i.owner_revision=? AND i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND i.scope='notifications' AND o.enabled=1 AND o.verified=1 AND a.shop_id=? AND a.customer_id=? AND a.preference_revision=? AND a.email=? AND a.enabled=1 AND a.challenge_id=? AND a.challenge_installation_id=i.installation_id AND a.verified_at IS NULL AND a.expires_at>? AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=o.owner_id AND r.consent_key=?) AND (SELECT count(*) FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND quota_day=?)<o.daily_limit AND (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<? ON CONFLICT(owner_id,event_key) DO NOTHING RETURNING attempt_id").bind(eventKey,attemptId,day,now,auth.installationId,auth.ownerId,auth.revision,auth.credentialHash,now,b.shopId,b.customerId,b.preferenceRevision,recipient,challenge,now,await customerConsentKey(b),day,day,globalLimit).first();
 return row?.attempt_id===attemptId?{ownerId:auth.ownerId,eventKey,attemptId}:null;
}
const live="EXISTS(SELECT 1 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision WHERE i.installation_id=? AND i.credential_hash=? AND i.owner_id=mail_customer_approvals.owner_id AND i.owner_revision=mail_customer_approvals.owner_revision AND i.scope='notifications' AND i.revoked=0 AND i.expires_at>? AND o.enabled=1 AND o.verified=1)";
// An address change is eligible only after the relay has independently
// recorded withdrawal of the old, device-issued invoice permission. Keep the
// revocation, challenge history and delivery ledger. Never touch operator
// approvals, a different device or other notification grants.
async function retireWithdrawnInvoice(db,auth,b){
 const args=[auth.ownerId,auth.revision,auth.installationId,b.shopId,b.customerId,b.preferenceRevision];
 const withdrawn=`SELECT m.preference_revision FROM mail_invoice_mailbox_requests m
 JOIN mail_customer_revocations v ON v.owner_id=m.owner_id AND v.consent_key=m.consent_key
 JOIN mail_customer_approvals a ON a.owner_id=m.owner_id AND a.owner_revision=m.owner_revision
 AND a.shop_id=m.shop_id AND a.customer_id=m.customer_id AND a.preference_revision=m.preference_revision
 AND a.challenge_id=m.challenge_id AND a.challenge_installation_id=m.device_id
 WHERE m.owner_id=? AND m.owner_revision=? AND m.device_id=? AND m.shop_id=? AND m.customer_id=?
 AND m.preference_revision<>? AND a.enabled=1 AND NOT EXISTS(SELECT 1 FROM mail_customer_financial_grants g
 WHERE g.owner_id=a.owner_id AND g.shop_id=a.shop_id AND g.customer_id=a.customer_id
 AND (g.kind<>'customer-invoice' OR g.preference_revision<>a.preference_revision OR g.owner_revision<>a.owner_revision))`;
 const scope=[auth.ownerId,auth.revision,b.shopId,b.customerId,...args];
 const where=`owner_id=? AND owner_revision=? AND shop_id=? AND customer_id=? AND preference_revision IN (${withdrawn})`;
 await db.prepare("DELETE FROM mail_customer_financial_grants WHERE kind='customer-invoice' AND "+where+" RETURNING preference_revision").bind(...scope).first();
 await db.prepare("DELETE FROM mail_customer_approvals WHERE "+where+" RETURNING preference_revision").bind(...scope).first();
}
async function enrollInvoice(db,auth,b,recipient,challengeId,now){
 if(!email(recipient)||await sha(['ARS customer address v1',recipient])!==b.addressProof)return false;
 const key=await customerConsentKey(b),address=await sha(['invoice cooldown',recipient.toLowerCase()]);
 // Reserve the rate-limited challenge before creating a pending approval.
 // A cooldown rejection leaves no recipient behind. Retries can only reuse
 // a matching unverified enrollment for this device and consent revision.
 const marker=await db.prepare(`INSERT INTO mail_invoice_mailbox_requests(challenge_id,owner_id,device_id,owner_revision,shop_id,customer_id,preference_revision,consent_key,address_key,requested_at)
 SELECT t.cid,t.oid,t.did,t.rev,t.sid,t.buyer,t.pref,t.ck,t.ak,t.ts
 FROM (SELECT ? AS cid,? AS oid,? AS did,? AS rev,? AS sid,? AS buyer,? AS pref,? AS ck,? AS ak,? AS ts,? AS recipient) t
 WHERE EXISTS(SELECT 1 FROM mail_invoice_review WHERE device_id=t.did AND revoked=0 AND approved_at<=t.ts AND owner_revision=t.rev)
 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_invoice_mailbox_confirm')
 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=t.oid AND consent_key=t.ck)
 AND NOT EXISTS(SELECT 1 FROM mail_customer_financial_grants WHERE owner_id=t.oid AND shop_id=t.sid AND customer_id=t.buyer)
 AND NOT EXISTS(SELECT 1 FROM mail_customer_approvals a WHERE a.owner_id=t.oid AND a.shop_id=t.sid AND a.customer_id=t.buyer
   AND NOT (a.owner_revision=t.rev AND a.preference_revision=t.pref AND a.email=t.recipient AND a.enabled=1 AND a.verified_at IS NULL
    AND EXISTS(SELECT 1 FROM mail_invoice_mailbox_requests p WHERE p.owner_id=t.oid AND p.device_id=t.did AND p.owner_revision=t.rev
      AND p.shop_id=t.sid AND p.customer_id=t.buyer AND p.preference_revision=t.pref AND p.consent_key=t.ck AND p.address_key=t.ak)))
 AND NOT EXISTS(SELECT 1 FROM mail_invoice_mailbox_requests WHERE address_key=t.ak AND requested_at>t.ts-300)
 AND NOT EXISTS(SELECT 1 FROM mail_invoice_mailbox_requests WHERE owner_id=t.oid AND shop_id=t.sid AND customer_id=t.buyer AND requested_at>t.ts-300)
 AND (SELECT count(*) FROM mail_invoice_mailbox_requests WHERE address_key=t.ak AND requested_at>t.ts-86400)<5
 RETURNING challenge_id`).bind(challengeId,auth.ownerId,auth.installationId,auth.revision,b.shopId,b.customerId,b.preferenceRevision,key,address,now,recipient).first();
 if(marker?.challenge_id!==challengeId)return false;
 await db.prepare(`INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled)
 VALUES(?,?,?,?,?,?,1) ON CONFLICT DO NOTHING RETURNING preference_revision`)
 .bind(auth.ownerId,auth.revision,b.shopId,b.customerId,b.preferenceRevision,recipient).first();
 return true;
}
export async function requestCustomerVerification({db,token,body,secret,apiKey,sender,globalDailyLimit,fetchImpl,invoice=false,invoiceEmail,linkId}){
 if(!secretValid(secret)||!validCustomerVerificationInput(body))return {state:'not-submitted'};
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'unauthorized'};
 try{
  if(linkId!==undefined&&(!invoice||!uuid(linkId)))return {state:'not-submitted'};
  const now=nowSeconds(),challengeId=linkId??crypto.randomUUID();
  const code=linkId?hex(crypto.getRandomValues(new Uint8Array(32))):code6();
  if(linkId&&email(invoiceEmail)&&await sha(['ARS customer address v1',invoiceEmail])===body.addressProof)await retireWithdrawnInvoice(db,auth,body);
  if(invoice&&!await enrollInvoice(db,auth,body,invoiceEmail,challengeId,now))return {state:'held-for-review'};
  const a=await approval(db,auth,body);if(!a)return {state:'held-for-review'};
  const digest=await proof(secret,auth,body,a.email,challengeId,code,invoice);
  const row=await db.prepare("UPDATE mail_customer_approvals SET challenge_id=?,challenge_installation_id=?,digest=?,requested_at=?,expires_at=?,attempts=0 WHERE owner_id=? AND owner_revision=? AND shop_id=? AND customer_id=? AND preference_revision=? AND email=? AND enabled=1 AND verified_at IS NULL AND (requested_at IS NULL OR requested_at<=?) AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=mail_customer_approvals.owner_id AND r.consent_key=?) AND "+live+" RETURNING challenge_id").bind(challengeId,auth.installationId,digest,now,now+600,auth.ownerId,auth.revision,body.shopId,body.customerId,body.preferenceRevision,a.email,now-300,await customerConsentKey(body),auth.installationId,auth.credentialHash,now).first();
  if(row?.challenge_id!==challengeId)return {state:'held-for-review'};
  let reservation=null;
  const result=await submitManagedProviderMail({apiKey,sender,authorizedRecipient:a.email,kind:'customer-mailbox-verification',rendered:linkId?invitation(challengeId,code):customerMailboxVerificationEmail(code,invoice),fetchImpl,reserve:async()=>{
   reservation=await reserve(db,auth,body,a.email,challengeId,globalDailyLimit);return !!reservation;
  }});
  if(!reservation)return {state:'held-for-review'};
  const accepted=result.state==='accepted';
  const settled=await settleMailDelivery(db,reservation,accepted?'accepted':'uncertain');
  return {state:accepted&&settled?'accepted':'uncertain',challengeId};
 }catch{return {state:'held-for-review'};}
}
export async function confirmCustomerVerification({db,token,body,secret,invoice=false}){
 if(!secretValid(secret)||!validCustomerVerificationInput(body,true))return {state:'not-confirmed'};
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'not-confirmed'};
 try{
  const a=await approval(db,auth,body);if(!a)return {state:'not-confirmed'};
  const now=nowSeconds(),digest=await proof(secret,auth,body,a.email,body.challengeId,body.code,invoice);
  const row=await db.prepare("UPDATE mail_customer_approvals SET attempts=attempts+1,verified_at=CASE WHEN digest=? THEN ? ELSE NULL END,digest=CASE WHEN digest=? THEN NULL ELSE digest END WHERE owner_id=? AND owner_revision=? AND shop_id=? AND customer_id=? AND preference_revision=? AND email=? AND enabled=1 AND verified_at IS NULL AND challenge_id=? AND challenge_installation_id=? AND expires_at>? AND attempts<5 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=mail_customer_approvals.owner_id AND r.consent_key=?) AND "+live+" RETURNING verified_at").bind(digest,now,digest,auth.ownerId,auth.revision,body.shopId,body.customerId,body.preferenceRevision,a.email,body.challengeId,auth.installationId,now,await customerConsentKey(body),auth.installationId,auth.credentialHash,now).first();
  return {state:row?.verified_at===now?'verified':'not-confirmed'};
 }catch{return {state:'not-confirmed'};}
}

export async function inspectCustomerVerification({db,token,body}){
 if(!validCustomerVerificationInput(body)||typeof body.addressProof!=='string')return {state:'held-for-review'};
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'held-for-review'};
 try{
  const a=await approval(db,auth,body);
  if(!a)return {state:'held-for-review'};
  return {state:'authorized',shopId:body.shopId,customerId:body.customerId,preferenceRevision:body.preferenceRevision,addressProof:body.addressProof,verified:a.verified_at!==null&&a.verified_at!==undefined,challengeId:a.challenge_installation_id===auth.installationId?a.challenge_id:null};
 }catch{return {state:'held-for-review'};}
}

// The browser supplies only a random challenge and a single-use capability.
// Recompute the address-bound digest and consume it atomically. The existing
// invoice trigger independently checks the source device and inserts the grant.
export async function confirmInvoiceLink(db,secret,value){
 if(!secretValid(secret)||typeof value!=='string'||value.length!==101)return false;
 const [challenge,key]=value.split('.');
 if(!uuid(challenge)||!/^[a-f0-9]{64}$/.test(key))return false;
 const a=await db.prepare(`SELECT owner_id,owner_revision,challenge_installation_id,shop_id,customer_id,preference_revision,email
 FROM mail_customer_approvals WHERE challenge_id=? AND verified_at IS NULL AND enabled=1 AND expires_at>unixepoch()`).bind(challenge).first();
 if(!a)return false;
 const auth={ownerId:a.owner_id,revision:a.owner_revision,installationId:a.challenge_installation_id};
 const scope={shopId:a.shop_id,customerId:a.customer_id,preferenceRevision:a.preference_revision};
 const digest=await proof(secret,auth,scope,a.email,challenge,key,true);
 const result=await db.prepare(`UPDATE mail_customer_approvals SET verified_at=unixepoch(),digest=NULL,attempts=attempts+1
 WHERE challenge_id=? AND digest=? AND owner_id=? AND owner_revision=? AND challenge_installation_id=?
 AND shop_id=? AND customer_id=? AND preference_revision=? AND email=? AND enabled=1 AND attempts<5
 AND verified_at IS NULL AND expires_at>unixepoch() AND requested_at<=unixepoch()
 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_invoice_mailbox_confirm')
 AND EXISTS(SELECT 1 FROM mail_invoice_mailbox_requests m WHERE m.challenge_id=mail_customer_approvals.challenge_id AND m.consent_key=?)
 AND EXISTS(SELECT 1 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND i.owner_revision=o.revision
 WHERE i.installation_id=mail_customer_approvals.challenge_installation_id AND i.owner_id=mail_customer_approvals.owner_id
 AND i.owner_revision=mail_customer_approvals.owner_revision AND i.revoked=0 AND i.scope='notifications'
 AND i.expires_at>unixepoch() AND o.enabled=1 AND o.verified=1)
 RETURNING challenge_id`).bind(challenge,digest,auth.ownerId,auth.revision,auth.installationId,scope.shopId,scope.customerId,scope.preferenceRevision,a.email,await customerConsentKey(scope)).first();
 return result?.challenge_id===challenge;
}
