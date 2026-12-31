import {configured} from '../production/boundary.mjs';
import {heldChallenge,resumeChallenge,owner112Challenge,owner112Device} from './held-challenge.mjs';
import {b64url,secretValid,sha256,normalizedEmail} from './google-identity.mjs';
import {openRecoveryKeys} from './recovery-envelope.mjs';

const enc=new TextEncoder();
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
function requireValid(ok){if(!ok)throw Error('Registered recovery unavailable.');}

// RFC 6238, SHA-1, 30 seconds, six digits. No future steps.
export async function phoneCode(seed,step){
 requireValid(typeof seed==='string'&&/^[A-Z2-7]{32}$/.test(seed)&&Number.isSafeInteger(step)&&step>=0);
 const bits=[...seed].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
 const raw=Uint8Array.from(bits.match(/.{8}/g),s=>parseInt(s,2));
 const key=await crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const counter=new DataView(new ArrayBuffer(8));
 counter.setBigUint64(0,BigInt(step));
 const mac=new DataView(await crypto.subtle.sign('HMAC',key,counter));
 return String((mac.getUint32(mac.getUint8(19)&15)&0x7fffffff)%1000000).padStart(6,'0');
}
async function match(seed,otp,at){
 const step=Math.floor(at/30);
 const [current,previous]=await Promise.all([phoneCode(seed,step),phoneCode(seed,step-1)]);
 if(otp===current)return step;
 requireValid(otp===previous);
 return step-1;
}
async function protect(secret,row,record,domain='ars-registered-test-v1'){
 const key=await crypto.subtle.importKey('raw',decode(secret),'AES-GCM',false,['encrypt','decrypt']);
 const additionalData=enc.encode(JSON.stringify([domain,row.owner_id,row.owner_revision,row.subject,row.email]));
 if(record){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,enc.encode(JSON.stringify(record)));
  return b64url(iv)+'.'+b64url(cipher);
 }
 const parts=row.wrapped.split('.');
 requireValid(parts.length===2&&parts[0].length===16);
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(parts[0]),additionalData},key,decode(parts[1]));
 return JSON.parse(new TextDecoder().decode(plain));
}
const approved=`FROM authorized_devices d JOIN business_owners o ON o.owner_id=d.owner_id AND o.revision=d.owner_revision
 WHERE d.device_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1 AND o.email=?`;
const signedIn=`SELECT 1 FROM device_signin_requests r JOIN business_owners o ON o.owner_id=r.owner_id AND o.revision=r.owner_revision
 WHERE r.request_id=? AND r.device_challenge=? AND r.expires_at>? AND r.phase=? AND r.enrollment_hash IS NULL
 AND o.enabled=1 AND o.email=? AND o.google_subject=registered_recovery.subject AND o.email=registered_recovery.email
 AND r.owner_id=registered_recovery.owner_id AND r.owner_revision=registered_recovery.owner_revision
 AND NOT EXISTS(SELECT 1 FROM authorized_devices WHERE request_id=r.request_id)`;

// Production supports custom domains without a production label.
export const registeredTestEnabled=env=>env.REGISTERED_RECOVERY_TEST==='true'&&
 !['SERVICE_ROLE','SERVICE_ID','PRODUCTION_ENABLED','WORKERS_SUBDOMAIN'].some(k=>Object.hasOwn(env,k))&&
 !/production/i.test(env.PUBLIC_ORIGIN);

// Invoked only behind the production edge's rate limit and D1 binding check.
// The TEST and production key envelopes are not interchangeable.
export const productionPhoneEnabled=env=>configured(env,'account-recovery')&&
 env.RECOVERY_PHONE_ENABLED==='true'&&secretValid(env.REGISTERED_RECOVERY_KEY)&&
 env.REGISTERED_RECOVERY_KEY!==env.GOOGLE_CLIENT_SECRET&&
 !['REGISTERED_RECOVERY_TEST','DEVICE_AUTOMATION_TEST','HELD_OWNER_TEST','DELL_RESUME_TEST','OWNER_112_TEST_DEVICE'].some(k=>Object.hasOwn(env,k));
export const phoneEnabled=env=>registeredTestEnabled(env)||productionPhoneEnabled(env);

// Only an approved PC may read the registered owner's two activity timestamps.
// Failure of this optional TEST query must leave manual recovery available.
export async function phoneActivity(env,one,deviceId,credential,at){
 if(!phoneEnabled(env))return {};
 const result=await one(env,`SELECT d.authorized_at,a.last_attempt,
  (SELECT MAX(claimed_at) FROM registered_recovery_claims c WHERE c.owner_id=a.owner_id AND c.owner_revision=a.owner_revision) AS last_claim
  FROM authorized_devices d JOIN business_owners o ON o.owner_id=d.owner_id AND o.revision=d.owner_revision
  JOIN registered_recovery a ON a.owner_id=o.owner_id AND a.owner_revision=o.revision AND a.email=o.email AND a.subject=o.google_subject
  WHERE d.device_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1`,deviceId,credential,at);
 if(!result)return {};
 const enabled=env.HELD_OWNER_TEST==='true'&&secretValid(env.OWNER_112_TEST_DEVICE)&&
  env.OWNER_112_TEST_DEVICE===await owner112Device(deviceId,result.authorized_at);
 return {phoneActivity:{lastAttempt:result.last_attempt,lastClaim:result.last_claim},...(enabled?{owner112:true}:{})};
}

export async function registeredRecovery(action,b,{env,one,now,idOk}){
 const secret=env.REGISTERED_RECOVERY_KEY;
 const live=productionPhoneEnabled(env);
 const domain=live?'ars-registered-production-v1:'+env.SERVICE_ID+':'+env.PUBLIC_ORIGIN:'ars-registered-test-v1';
 requireValid(!live||['enroll','recover','check'].includes(action));
 requireValid((live||registeredTestEnabled(env))&&secretValid(secret)&&secret!==env.GOOGLE_CLIENT_SECRET);
 const builtIn=action==='owner-112';
 const resume=builtIn||action==='dell-resume',held=resume||action==='held-owner';
 if(held)requireValid(env.HELD_OWNER_TEST==='true'&&
  ['https://ars-account-broker-staging.e2145286.workers.dev','https://ars-fixture.example'].includes(env.PUBLIC_ORIGIN));
 const fields=held?['requestId','otp','originalId','originalVerifier','requestDigest','incidentAt']:action==='enroll'?['deviceId','otp','seed','envelope','recoveryCode']:action==='recover'?['requestId','otp']:['requestId'];
 if(resume)fields.push('caseAt');
 requireValid(Object.keys(b).sort().join(',')===[...fields,'deviceVerifier','email'].sort().join(',')&&secretValid(b.deviceVerifier));
 const email=normalizedEmail(b.email),hash=await sha256(b.deviceVerifier);
 const result={email,deviceAuthorized:false,recoveryAuthorized:false};
 if(action!=='check')requireValid(typeof b.otp==='string'&&/^\d{6}$/.test(b.otp));
 if(action==='enroll'){
  requireValid(idOk(b.deviceId));
  const row=await one(env,`SELECT o.owner_id,o.revision AS owner_revision,o.google_subject AS subject,o.email ${approved}`,b.deviceId,hash,now(),email);
  requireValid(row);
  const step=await match(b.seed,b.otp,now());
  await openRecoveryKeys(b.envelope,{ownerId:row.owner_id,recoveryCode:b.recoveryCode});
  const wrapped=await protect(secret,row,{seed:b.seed,envelope:b.envelope,recoveryCode:b.recoveryCode},domain);
  const saved=await one(env,`INSERT INTO registered_recovery(owner_id,owner_revision,subject,email,wrapped,last_step)
   SELECT o.owner_id,o.revision,o.google_subject,o.email,?,? ${approved}
   AND o.owner_id=? AND o.revision=? AND o.google_subject=? ON CONFLICT DO NOTHING RETURNING *`,
   wrapped,step,b.deviceId,hash,now(),email,row.owner_id,row.owner_revision,row.subject);
  requireValid(saved&&saved.wrapped===wrapped);
  const copy=await protect(secret,saved,null,domain);
  await openRecoveryKeys(copy.envelope,{ownerId:saved.owner_id,recoveryCode:copy.recoveryCode});
  return {...result,ownerId:saved.owner_id,enrolled:true};
 }
 requireValid(idOk(b.requestId));
 // Require both the original device and a fresh Google sign-in. Recheck
 // revocation inside the final atomic claim, including concurrent changes.
 let challenge=hash, binding=signedIn, device=[];
 if(held){
  requireValid(idOk(b.originalId)&&secretValid(b.originalVerifier)&&b.incidentAt<now());
  challenge=await heldChallenge(b.originalId,b.requestDigest,b.incidentAt,b.deviceVerifier);
  if(resume){
   // Separate opt-in for a single original TEST device. Never reuse the
   // old Dell request setting. The new path expires a week after the incident.
   const at=now();
   requireValid(Number.isSafeInteger(b.caseAt)&&b.incidentAt<b.caseAt);
   if(builtIn)requireValid(secretValid(env.OWNER_112_TEST_DEVICE)&&b.caseAt<at&&at<b.incidentAt+604800);
   else requireValid(secretValid(env.DELL_RESUME_TEST)&&b.caseAt+90<at&&at<b.caseAt+604800);
   const original=await one(env,`SELECT authorized_at FROM authorized_devices d
    WHERE device_id=? AND credential_hash=? AND revoked_at IS NULL AND expires_at>?
    AND authorized_at<? AND (SELECT COUNT(*) FROM authorized_devices a WHERE a.authorized_at=d.authorized_at)=1`,
    b.originalId,await sha256(b.originalVerifier),at,b.incidentAt);
   if(builtIn){
    requireValid(original&&env.OWNER_112_TEST_DEVICE===await owner112Device(b.originalId,original.authorized_at));
    challenge=await owner112Challenge(b.originalId,b.requestDigest,b.incidentAt,b.deviceVerifier,b.caseAt);
   }else{
    requireValid(original&&env.DELL_RESUME_TEST===await sha256(JSON.stringify(
    ['ars-dell-test-1.1.10',b.requestDigest,b.caseAt,original.authorized_at])));
   challenge=await resumeChallenge(b.originalId,b.requestDigest,b.incidentAt,b.deviceVerifier,b.caseAt);
   }
   // The pre-incident authenticator watermark is tested inside BOTH the
   // attempt reservation and the final D1 claim. The consume trigger advances
   // last_step past the fixed request time, even for concurrent sessions.
   binding+=` AND registered_recovery.last_step*30+30<? AND r.created_at>?
    AND EXISTS(SELECT 1 FROM authorized_devices a WHERE a.device_id=? AND a.authorized_at=?)`;
   device.push(b.incidentAt,b.caseAt,b.originalId,original.authorized_at);
  }
  binding+=` AND r.created_at>? AND EXISTS(SELECT 1 FROM authorized_devices original
   WHERE original.device_id=? AND original.credential_hash=? AND original.revoked_at IS NULL
   AND original.authorized_at<? AND original.expires_at>?
   AND original.owner_id=r.owner_id AND original.owner_revision=r.owner_revision)`;
  device.push(b.incidentAt,b.originalId,await sha256(b.originalVerifier),b.incidentAt);
 }
 const args=phase=>[b.requestId,challenge,now(),phase,email,...(held?[...device,now()]:[])];
 if(action==='check'){
  const claim=await one(env,`SELECT owner_id FROM registered_recovery WHERE EXISTS(${signedIn})
   AND EXISTS(SELECT 1 FROM registered_recovery_claims c WHERE c.request_id=? AND c.owner_id=registered_recovery.owner_id
    AND c.owner_revision=registered_recovery.owner_revision AND c.step=registered_recovery.last_step)`,...args('expired'),b.requestId);
  requireValid(claim);
  return {...result,ownerId:claim.owner_id,current:true};
 }
 requireValid(held||action==='recover');
 // Reserve an attempt before checking the phone code, shared by all sign-ins for this owner.
 const at=now(),cutoff=at-900;
 const row=await one(env,`UPDATE registered_recovery SET last_attempt=?,attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,
  window_start=CASE WHEN window_start<=? THEN ? ELSE window_start END
  WHERE (window_start<=? OR attempts<5) AND EXISTS(${binding}) RETURNING *`,at,cutoff,cutoff,at,cutoff,...args('pending-approval'));
 requireValid(row);
 const record=await protect(secret,row,null,domain);
 const step=await match(record.seed,b.otp,now());
 requireValid(step>row.last_step&&(!resume||(step*30>b.caseAt&&now()<(builtIn?b.incidentAt:b.caseAt)+604800)));
 // Recheck all bindings and atomically burn both the sign-in and phone step.
 const claimed=await one(env,`INSERT INTO registered_recovery_claims(request_id,owner_id,owner_revision,step,claimed_at)
  SELECT ?,owner_id,owner_revision,?,? FROM registered_recovery WHERE wrapped=? AND last_step<? AND EXISTS(${binding})
  ON CONFLICT DO NOTHING RETURNING owner_id`,b.requestId,step,now(),row.wrapped,step,...args('pending-approval'));
 requireValid(claimed);
 if(resume)return {...result,ownerId:claimed.owner_id,requestDigest:b.requestDigest,
  requestId:b.requestId,action:builtIn?'reconcile-windows-test-112':'reconcile-dell-test-credit-v1',expiresAt:now()+90};
 if(held)return {...result,ownerId:claimed.owner_id,requestDigest:b.requestDigest,
  ownerVerified:true,operationalRecoveryAuthorized:false};
 return {...result,ownerId:claimed.owner_id,envelope:record.envelope,recoveryCode:record.recoveryCode};
}
