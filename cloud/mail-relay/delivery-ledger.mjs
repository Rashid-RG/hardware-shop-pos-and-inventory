// Internal mail-relay persistence primitives. No HTTP endpoint or enrollment
// route is exposed. A trusted service supplies the database and global quota.
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const identityPattern=/^[A-Za-z0-9_-]{1,128}$/;
const eventPattern=/^[A-Za-z0-9:._-]{1,256}$/;
const notificationKinds=new Set(['registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary']);
const seconds=()=>Math.floor(Date.now()/1000);
const sha256=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
const validEmail=value=>typeof value==='string'&&value.length<=254&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);

export async function hashInstallationCredential(token){
 if(typeof token!=='string'||!tokenPattern.test(token))throw Error('Invalid installation credential.');
 return sha256(JSON.stringify(['ARS managed mail credential v1',token]));
}

const scopeAllows=(scope,verified,kind)=>(scope==='verification'&&verified===0&&kind==='owner-verification')||(scope==='notifications'&&verified===1&&notificationKinds.has(kind));

// Authentication derives identity and recipient from authoritative rows, never
// from a caller-supplied email. Verification-only credentials cannot send
// business notifications. Password recovery is intentionally excluded.
export async function authorizeMailInstallation(db,token,kind){
 try{
  const hash=await hashInstallationCredential(token);
  const row=await db.prepare("SELECT i.installation_id,i.owner_id,i.owner_revision,i.scope,i.expires_at,o.email,o.verified FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision WHERE i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND o.enabled=1").bind(hash,seconds()).first();
  if(!row||!validEmail(row.email)||!scopeAllows(row.scope,row.verified,kind))return null;
  return Object.freeze({installationId:row.installation_id,ownerId:row.owner_id,revision:row.owner_revision,credentialHash:hash,recipient:row.email,expiresAt:row.expires_at,kind});
 }catch{return null;}
}

// A single atomic INSERT ... SELECT rechecks live authorization, consumes
// both quota budgets, and reserves the stable owner/event identity. No
// read-then-insert race. Rotation of a credential or revision cannot resend
// a previously reserved event. A false reservation never permits submission.
export async function reserveMailDelivery(db,authorization,eventId,globalDailyLimit){
 if(!authorization||!identityPattern.test(authorization.installationId||'')||!identityPattern.test(authorization.ownerId||'')||typeof eventId!=='string'||!eventPattern.test(eventId)||!Number.isSafeInteger(globalDailyLimit)||globalDailyLimit<1||globalDailyLimit>100000||!validEmail(authorization.recipient))return null;
 const kind=authorization.kind;
 if(kind!=='owner-verification'&&!notificationKinds.has(kind))return null;
 const now=seconds(),day=Math.floor(now/86400),attemptId=crypto.randomUUID();
 const eventKey=await sha256(JSON.stringify(['ARS mail event v1',authorization.ownerId,kind,eventId]));
 try{
  const row=await db.prepare(`INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state)
 SELECT o.owner_id,?,i.installation_id,o.revision,?,?,?,?,'reserved'
 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 WHERE i.installation_id=? AND i.owner_id=? AND i.owner_revision=? AND i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND o.enabled=1 AND o.email=?
 AND ((i.scope='verification' AND o.verified=0 AND ?='owner-verification') OR (i.scope='notifications' AND o.verified=1 AND ?<>'owner-verification'))
 AND (SELECT count(*) FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND quota_day=?)<o.daily_limit
 AND (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<?
 ON CONFLICT(owner_id,event_key) DO NOTHING RETURNING attempt_id`).bind(eventKey,kind,attemptId,day,now,authorization.installationId,authorization.ownerId,authorization.revision,authorization.credentialHash,now,authorization.recipient,kind,kind,day,day,globalDailyLimit).first();
  return row?.attempt_id===attemptId?Object.freeze({ownerId:authorization.ownerId,eventKey,attemptId}):null;
 }catch{return null;}
}

// Reserved rows surviving a crash are never claimable for another send.
// Only the original attempt can settle; no retry/reset/delete operation.
export async function settleMailDelivery(db,reservation,state){
 if(!reservation||!['accepted','uncertain'].includes(state))return false;
 try{
  const row=await db.prepare("UPDATE mail_delivery_ledger SET state=?,settled_at=? WHERE owner_id=? AND event_key=? AND attempt_id=? AND state='reserved' RETURNING attempt_id").bind(state,seconds(),reservation.ownerId,reservation.eventKey,reservation.attemptId).first();
  return row?.attempt_id===reservation.attemptId;
 }catch{return false;}
}
