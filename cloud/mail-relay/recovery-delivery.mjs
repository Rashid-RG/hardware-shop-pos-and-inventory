// Internal staging transport for locally generated password-recovery OTPs.
// Only an already verified installation can submit to its bound owner.
// The relay never accepts a password or changes the local recovery state.
import {authorizeMailInstallation,settleMailDelivery} from './delivery-ledger.mjs';
import {submitManagedProviderMail} from './brevo-provider.mjs';
import {passwordRecoveryEmail} from '../../backend/services/businessEmail.mjs';

const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const sha256=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
export function validRecoveryDelivery(body){
 return !!body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===2&&Object.hasOwn(body,'challengeId')&&Object.hasOwn(body,'code')&&uuid(body.challengeId)&&typeof body.code==='string'&&/^\d{6}$/.test(body.code);
}
async function reserve(db,auth,challengeId,globalDailyLimit){
 const now=Math.floor(Date.now()/1000),day=Math.floor(now/86400),attemptId=crypto.randomUUID();
 const eventKey=await sha256(JSON.stringify(['ARS mail event v1',auth.ownerId,'password-recovery',challengeId]));
 try{
  const row=await db.prepare(`INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state)
 SELECT o.owner_id,?,i.installation_id,o.revision,'password-recovery',?,?,?,'reserved'
 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 WHERE i.installation_id=? AND i.owner_id=? AND i.owner_revision=? AND i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND i.scope='notifications' AND o.enabled=1 AND o.verified=1 AND o.email=?
 AND NOT EXISTS(SELECT 1 FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND kind='password-recovery' AND reserved_at>?)
 AND (SELECT count(*) FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND quota_day=?)<o.daily_limit
 AND (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<?
 ON CONFLICT(owner_id,event_key) DO NOTHING RETURNING attempt_id`).bind(eventKey,attemptId,day,now,auth.installationId,auth.ownerId,auth.revision,auth.credentialHash,now,auth.recipient,now-300,day,day,globalDailyLimit).first();
  return row?.attempt_id===attemptId?{ownerId:auth.ownerId,eventKey,attemptId}:null;
 }catch{return null;}
}
export async function deliverRecoveryCode({db,token,body,apiKey,sender,globalDailyLimit,fetchImpl=globalThis.fetch}){
 if(!validRecoveryDelivery(body)||!Number.isSafeInteger(globalDailyLimit)||globalDailyLimit<1||globalDailyLimit>100000)return {state:'not-submitted'};
 // The invoice permission is used solely to establish verified notification
 // scope. Recovery has a separate reservation kind and cooldown.
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'unauthorized'};
 let reservation=null;
 const result=await submitManagedProviderMail({apiKey,sender,authorizedRecipient:auth.recipient,kind:'password-recovery',rendered:passwordRecoveryEmail(body.code),fetchImpl,reserve:async()=>{
  reservation=await reserve(db,auth,body.challengeId,globalDailyLimit);
  return !!reservation;
 }});
 if(!reservation)return {state:'held-for-review'};
 const state=result.state==='accepted'?'accepted':'uncertain';
 if(!await settleMailDelivery(db,reservation,state))return {state:'held-for-review'};
 return {state};
}
