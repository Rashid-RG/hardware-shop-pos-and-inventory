// A random bootstrap identifies a request. It grants no mail privileges.
// Keep unconfirmed destinations and network addresses out of D1.
import {hashInstallationCredential} from './delivery-ledger.mjs';
import {submitManagedProviderMail} from './brevo-provider.mjs';
import {code6} from './verification.mjs';
import {ownerVerificationEmail} from '../../backend/services/businessEmail.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const credential=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(x);
const encoder=new TextEncoder();
async function mac(key,...values){
 const data=encoder.encode(JSON.stringify(['ARS owner signup v1',...values]));
 const bytes=await crypto.subtle.sign('HMAC',key,data);
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function mailbox(address){
 if(typeof address!=='string'||address.length>254||address!==address.toLowerCase()||
    !/^[a-z0-9_%+'-]+(?:\.[a-z0-9_%+'-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address))return null;
 const [local,domain]=address.split('@');
 if(local.length>64||domain.split('.').some(s=>s.length>63||s.startsWith('-')||s.endsWith('-')))return null;
 // Group aliases for rate limits only. Send to the exact registered address.
 const base=local.split('+')[0];
 return ['gmail.com','googlemail.com'].includes(domain)?base.replaceAll('.','')+'@gmail.com':base+'@'+domain;
}
export async function ownerSignup({operation,body,token,ip,env,sender,fetchImpl}){
 const db=env.DB,now=Math.floor(Date.now()/1000),day=Math.floor(now/86400);
 const denied={state:'not-confirmed'};
 if(!credential(token)||!body||typeof body!=='object'||Array.isArray(body))return denied;
 const moves=env.MAIL_REVIEWED_MOVE_ENABLED==='true';
 // A local installation alias is used for Windows credential binding only.
 // The relay keeps its original owner identity and all previous receipts.
 const replacement=moves?` OR EXISTS(SELECT 1 FROM mail_owner_move m WHERE m.target_id=i.installation_id
   AND m.owner_id=i.owner_id AND m.owner_revision=i.owner_revision AND m.consumed_at IS NOT NULL)`:'';
 const bootstrap=await hashInstallationCredential(token);
 if(operation==='invoice-review'){
  // Reviewed replacements require a fresh independent invoice decision.
  // The advance trusted-owner grant below remains original-device only.
  const movedInvoice=moves&&env.MAIL_RELAY_MODE==='staging'?` OR EXISTS(
    SELECT 1 FROM mail_reviewed_invoice_source mv WHERE mv.target_id=i.installation_id
    AND mv.owner_id=i.owner_id AND mv.owner_revision=i.owner_revision)`:'';

  const {deviceId,nextToken}=body;
  if(env.MAIL_INVOICE_REVIEW_ENABLED!=='true'||Object.keys(body).length!==2||
    !uuid(deviceId)||!credential(nextToken)||nextToken===token)return denied;
  const hash=await hashInstallationCredential(nextToken);
  if(!await db.prepare("SELECT 1 AS ready FROM sqlite_schema WHERE type='trigger' AND name='mail_invoice_authorize'").bind().first())return denied;
  const row=await db.prepare(`INSERT INTO mail_invoice_review(source_id,device_id,secret_hash,owner_revision,requested_at)
   SELECT i.installation_id,?,?,o.revision,? FROM mail_installations i
   JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
   JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash
    AND s.email=o.email COLLATE BINARY
   WHERE i.credential_hash=? AND i.scope='verification' AND i.revoked=0 AND i.expires_at>?
    AND o.enabled=1 AND o.verified=1 AND (o.owner_id='self_'||i.installation_id${movedInvoice})
    AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE installation_id=? OR credential_hash=?)
   ON CONFLICT(source_id) DO NOTHING RETURNING source_id`).bind(deviceId,hash,now,bootstrap,now,deviceId,hash).first();
  // Only a newly created request can consume the operator's advance
  // authorization. Never promote a stale, replaced or revoked request.
  const trusted=env.MAIL_TRUSTED_INVOICE_OWNER;
  if(row&&env.MAIL_RELAY_MODE==='staging'&&typeof trusted==='string'&&mailbox(trusted)){
   const granted=await db.prepare(`UPDATE mail_invoice_review
    SET approved_at=?,approval_ref='trusted-owner-v1:'||device_id
    WHERE source_id=? AND device_id=? AND secret_hash=? AND requested_at=?
     AND revoked=0 AND approved_at IS NULL AND approval_ref IS NULL
     AND EXISTS(SELECT 1 FROM mail_installations i
      JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
      JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash
      WHERE i.installation_id=mail_invoice_review.source_id AND i.credential_hash=?
       AND i.owner_revision=mail_invoice_review.owner_revision AND i.owner_id='self_'||i.installation_id
       AND i.revoked=0 AND i.scope='verification' AND i.expires_at>?
       AND o.enabled=1 AND o.verified=1 AND o.email=? COLLATE BINARY
       AND s.email=o.email COLLATE BINARY AND s.confirmed_at BETWEEN ? AND ?)
     AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_invoice_authorize')
    RETURNING device_id`).bind(now,row.source_id,deviceId,hash,now,bootstrap,now,trusted,now-600,now).first();
   if(granted)return {state:'approved'};
  }
  if(row)return {state:'pending'};
  // Repeated checks must describe only the same device and credential.
  const existing=await db.prepare(`SELECT r.approved_at FROM mail_invoice_review r
    JOIN mail_installations i ON i.installation_id=r.source_id AND i.owner_revision=r.owner_revision
    JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
    JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash
    WHERE i.credential_hash=? AND i.scope='verification' AND i.revoked=0 AND i.expires_at>?
    AND o.enabled=1 AND o.verified=1 AND (o.owner_id='self_'||i.installation_id${movedInvoice})
    AND s.email=o.email COLLATE BINARY AND s.confirmed_at IS NOT NULL
    AND r.device_id=? AND r.secret_hash=? AND r.revoked=0 AND r.approved_at IS NULL
    AND r.requested_at BETWEEN ? AND ?`).bind(bootstrap,now,deviceId,hash,now-604799,now).first();
  return existing?{state:'pending'}:denied;
 }
 if(operation==='renew'){
  if(env.MAIL_OWNER_PROOF_RENEWAL_ENABLED!=='true'||Object.keys(body).length!==1||
     !credential(body.nextToken)||body.nextToken===token)return denied;
  const next=await hashInstallationCredential(body.nextToken);
  // Refuse to rotate on an older database without the atomic proof trigger.
  const rotated=await db.prepare(`UPDATE mail_installations SET credential_hash=?,expires_at=?
   WHERE credential_hash=? AND revoked=0 AND scope='verification' AND expires_at>? AND expires_at<=?
    AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_signup_rotate_proof')
    AND EXISTS(SELECT 1 FROM mail_owners o JOIN mail_signup s ON s.email=o.email COLLATE BINARY
      WHERE o.owner_id=mail_installations.owner_id AND o.revision=mail_installations.owner_revision
       AND o.enabled=1 AND o.verified=1 AND (o.owner_id='self_'||mail_installations.installation_id${moves?` OR EXISTS(SELECT 1 FROM mail_owner_move m WHERE m.target_id=mail_installations.installation_id
         AND m.owner_id=o.owner_id AND m.owner_revision=o.revision AND m.consumed_at IS NOT NULL)
         AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_moved_proof_rotation')`:''})
       AND s.installation_id=mail_installations.installation_id AND s.confirmed_at IS NOT NULL
       AND s.credential_hash=mail_installations.credential_hash AND s.bootstrap_hash<>?)
    AND NOT EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=mail_installations.installation_id)
   RETURNING installation_id`).bind(next,now+2592000,bootstrap,now,now+604800,next).first();
  return rotated?{state:'rotated'}:denied;
 }
 if(operation==='status'){
  if(Object.keys(body).length)return denied;
  const row=await db.prepare(`SELECT 'self_'||i.installation_id ownerId,i.installation_id installationId,o.email,o.revision,i.expires_at expiresAt
   FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
   JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash AND s.email=o.email COLLATE BINARY
   WHERE i.credential_hash=? AND i.scope='verification' AND i.revoked=0 AND i.expires_at>?
    AND o.enabled=1 AND o.verified=1 AND (o.owner_id='self_'||i.installation_id${replacement})`).bind(bootstrap,now).first();
  return row?{state:'authorized',scope:'owner-proof',...row}:denied;
 }
 const {email,installationId:id}=body,recipient=mailbox(email);
 if(!recipient||!uuid(id))return denied;
 const key=await crypto.subtle.importKey('raw',encoder.encode(env.MAIL_VERIFICATION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const proofFor=(challenge,code)=>mac(key,'code',id,bootstrap,email,challenge,code);
 if(operation==='request'){
  if(Object.keys(body).length!==2)return denied;
  const challengeId=crypto.randomUUID(),code=code6();
  const destination=await mac(key,'recipient',recipient),network=await mac(key,'ip',ip);
  const proof=await proofFor(challengeId,code),limit=Number(env.MAIL_GLOBAL_DAILY_LIMIT);
  let checked=false,reply=challengeId;
  await submitManagedProviderMail({
   sender,apiKey:env.BREVO_API_KEY,authorizedRecipient:email,kind:'owner-verification',
   rendered:ownerVerificationEmail(code),fetchImpl,
   reserve:async()=>{
    const row=await db.prepare(`INSERT INTO mail_signup
     (challenge_id,installation_id,bootstrap_hash,mailbox_key,network_key,proof,requested_at,quota_day,global_limit)
     SELECT ?,?,?,?,?,?,?,?,?
     WHERE (NOT EXISTS(SELECT 1 FROM mail_owners WHERE email=?)${moves?`
       OR EXISTS(SELECT 1 FROM mail_owner_move_ready WHERE target_id=? AND email=? COLLATE BINARY
        AND approved_at<=? AND expires_at>?)`:''})
      AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE installation_id=? OR credential_hash=?)
      AND NOT EXISTS(SELECT 1 FROM mail_enrollment_invites WHERE installation_id=?)
      AND NOT EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=?)
      AND NOT EXISTS(SELECT 1 FROM mail_signup WHERE mailbox_key=? AND requested_at>?)
      AND (SELECT count(*) FROM mail_signup WHERE mailbox_key=? AND requested_at>?)<5
      AND (SELECT count(*) FROM mail_signup WHERE installation_id=? AND requested_at>?)<5
      AND (SELECT count(*) FROM mail_signup WHERE network_key=? AND requested_at>?)<10
      AND (SELECT count(*) FROM mail_signup WHERE quota_day=?)<50
      AND (SELECT count(*) FROM mail_signup WHERE quota_day=?)
        +(SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<?
     RETURNING challenge_id`).bind(challengeId,id,bootstrap,destination,network,proof,now,day,limit,
      email,...(moves?[id,email,now,now]:[]),id,bootstrap,id,id,destination,now-60,destination,now-86400,id,now-86400,network,now-86400,day,day,day,limit).first();
    if(!row){
     // Keep a still-current challenge usable on double clicks and reconnects.
     const previous=await db.prepare(`SELECT challenge_id FROM mail_signup
      WHERE installation_id=? AND bootstrap_hash=? AND mailbox_key=? AND requested_at>?
       AND confirmed_at IS NULL AND attempts<5 ORDER BY requested_at DESC LIMIT 1`)
      .bind(id,bootstrap,destination,now-60).first();
     if(previous)reply=previous.challenge_id;
    }
    checked=true;
    return row?.challenge_id===challengeId;
   }
  });
  // Avoid disclosing which addresses are already registered. Never retry
  // uncertain submissions. A received code remains usable for ten minutes.
  return checked?{state:'pending',challengeId:reply}:denied;
 }
 const {challengeId,code,nextToken}=body;
 if(operation!=='confirm'||Object.keys(body).length!==5||!uuid(challengeId)||
    typeof code!=='string'||!/^\d{6}$/.test(code)||!credential(nextToken)||nextToken===token)return denied;
 const proof=await proofFor(challengeId,code),next=await hashInstallationCredential(nextToken);
 const row=await db.prepare(`UPDATE mail_signup SET attempts=attempts+1,
    confirmed_at=CASE WHEN proof=? THEN ? END,
    email=CASE WHEN proof=? THEN ? END,
    credential_hash=CASE WHEN proof=? THEN ? END
   WHERE challenge_id=? AND installation_id=? AND bootstrap_hash=? AND confirmed_at IS NULL
    AND requested_at>? AND attempts<5
    AND NOT EXISTS(SELECT 1 FROM mail_signup newer WHERE newer.installation_id=mail_signup.installation_id
      AND newer.bootstrap_hash=mail_signup.bootstrap_hash AND newer.requested_at>mail_signup.requested_at)
    AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE credential_hash=?)
    ${moves?'':'AND NOT EXISTS(SELECT 1 FROM mail_owners WHERE email=?)'}
   RETURNING confirmed_at`).bind(proof,now,proof,email,proof,next,challengeId,id,bootstrap,now-600,bootstrap,...(moves?[]:[email])).first();
 return row?.confirmed_at===now?{state:'verified'}:denied;
}
