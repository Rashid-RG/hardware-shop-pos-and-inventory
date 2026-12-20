// Staging registration verification for a pre-provisioned owner/installation.
// No self-enrollment, email changes or password recovery are authorized here.
import {authorizeMailInstallation,hashInstallationCredential,reserveMailDelivery,settleMailDelivery} from './delivery-ledger.mjs';
import {submitManagedProviderMail} from './brevo-provider.mjs';
import {ownerVerificationEmail} from '../../backend/services/businessEmail.mjs';

const nowSeconds=()=>Math.floor(Date.now()/1000);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const tokenValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
export function code6(){
 const bytes=new Uint32Array(1);
 do{crypto.getRandomValues(bytes);}while(bytes[0]>=4294000000);
 return String(bytes[0]%1000000).padStart(6,'0');
}
async function digest(secret,authorization,challengeId,code){
 if(!tokenValid(secret))throw Error('Verification secret unavailable.');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(['ARS mail verification v1',authorization.ownerId,authorization.installationId,authorization.revision,authorization.recipient,challengeId,code])));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function requestMailVerification({db,token,secret,apiKey,sender,globalDailyLimit,fetchImpl=globalThis.fetch}){
 if(!tokenValid(secret))return {state:'unavailable'};
 const auth=await authorizeMailInstallation(db,token,'owner-verification');
 if(!auth)return {state:'unauthorized'};
 const challengeId=crypto.randomUUID(),code=code6(),now=nowSeconds();
 try{
  const proof=await digest(secret,auth,challengeId,code);
  // Recheck live credential and owner under the single write statement.
  // A durable 60-second owner cooldown also applies to different devices.
  const row=await db.prepare("INSERT INTO mail_verification_challenges(owner_id,installation_id,owner_revision,challenge_id,digest,requested_at,expires_at,attempts) SELECT o.owner_id,i.installation_id,o.revision,?,?,?, ?,0 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision WHERE i.installation_id=? AND i.credential_hash=? AND i.owner_revision=? AND i.scope='verification' AND i.revoked=0 AND i.expires_at>? AND o.enabled=1 AND o.verified=0 ON CONFLICT(owner_id) DO UPDATE SET installation_id=excluded.installation_id,owner_revision=excluded.owner_revision,challenge_id=excluded.challenge_id,digest=excluded.digest,requested_at=excluded.requested_at,expires_at=excluded.expires_at,attempts=0,confirmed_at=NULL,next_credential_hash=NULL WHERE mail_verification_challenges.confirmed_at IS NULL AND mail_verification_challenges.requested_at<=? RETURNING challenge_id").bind(challengeId,proof,now,now+600,auth.installationId,auth.credentialHash,auth.revision,now,now-60).first();
  if(row?.challenge_id!==challengeId)return {state:'held-for-review'};
  let reservation=null;
  const result=await submitManagedProviderMail({apiKey,sender,authorizedRecipient:auth.recipient,kind:'owner-verification',rendered:ownerVerificationEmail(code),fetchImpl,reserve:async()=>{
   reservation=await reserveMailDelivery(db,auth,challengeId,globalDailyLimit);
   return !!reservation;
  }});
  if(!reservation)return {state:'held-for-review'};
  const accepted=result.state==='accepted';
  const settled=await settleMailDelivery(db,reservation,accepted?'accepted':'uncertain');
  // Even on uncertain provider delivery, a genuine received code may be
  // confirmed. No automatic resend and no OTP in the response.
  return {state:accepted&&settled?'accepted':'uncertain',challengeId};
 }catch{return {state:'held-for-review'};}
}

export async function confirmMailVerification({db,token,secret,challengeId,code,nextToken}){
 if(!tokenValid(secret)||!uuid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code)||!tokenValid(nextToken)||nextToken===token)return {state:'not-confirmed'};
 const auth=await authorizeMailInstallation(db,token,'owner-verification');
 if(!auth)return {state:'not-confirmed'};
 try{
  const now=nowSeconds(),proof=await digest(secret,auth,challengeId,code),nextHash=await hashInstallationCredential(nextToken);
  // Each valid-format attempt consumes one try, including failures. The
  // trigger atomically verifies the owner and replaces the bootstrap token.
  // The client must durably retain its new random token before confirming.
  const row=await db.prepare("UPDATE mail_verification_challenges SET attempts=attempts+1,confirmed_at=CASE WHEN digest=? THEN ? ELSE NULL END,next_credential_hash=CASE WHEN digest=? THEN ? ELSE NULL END WHERE owner_id=? AND installation_id=? AND owner_revision=? AND challenge_id=? AND confirmed_at IS NULL AND expires_at>? AND attempts<5 AND EXISTS(SELECT 1 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision WHERE i.installation_id=mail_verification_challenges.installation_id AND i.credential_hash=? AND i.scope='verification' AND i.revoked=0 AND i.expires_at>? AND o.enabled=1 AND o.verified=0) RETURNING confirmed_at").bind(proof,now,proof,nextHash,auth.ownerId,auth.installationId,auth.revision,challengeId,now,auth.credentialHash,now).first();
  return {state:row?.confirmed_at===now?'verified':'not-confirmed'};
 }catch{return {state:'not-confirmed'};}
}
