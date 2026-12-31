import {registeredRecovery,phoneActivity,phoneEnabled} from './registered-recovery.mjs';
import {deviceAutomationEnabled,renewTestDevice} from './device-automation.mjs';
import {normalizedEmail,randomSecret,secretValid,sha256,verifyGoogleIdentity,googlePublicKeys} from './google-identity.mjs';
import {validateRecoveryEnvelope} from './recovery-envelope.mjs';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
const json=(value,status=200)=>Response.json(value,{status,headers});
const plain=(value,status=200)=>new Response(value,{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
const idOk=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const tokenCookie='__Host-ars-google-browser';
function config(env){
 const url=new URL(env.PUBLIC_ORIGIN);
 if(url.protocol!=='https:'||url.origin!==env.PUBLIC_ORIGIN||! /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID||'')||typeof env.GOOGLE_CLIENT_SECRET!=='string'||env.GOOGLE_CLIENT_SECRET.length<16||!env.DB?.prepare)throw Error('Account broker unavailable.');
 return {origin:url.origin,clientId:env.GOOGLE_CLIENT_ID,secret:env.GOOGLE_CLIENT_SECRET,redirect:url.origin+'/v1/google/callback'};
}
async function body(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''))throw Error('Invalid request.');
 const reader=req.body?.getReader();if(!reader)throw Error('Invalid request.');
 let size=0,chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();throw Error('Invalid request.');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const all=new Uint8Array(size);let offset=0;for(const c of chunks){all.set(c,offset);offset+=c.length;}
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all));
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid request.');return value;
}
const query=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
const one=(env,sql,...args)=>query(env,sql,...args).first();
function cookie(req){
 const values=(req.headers.get('Cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(tokenCookie+'='));
 return values.length===1?values[0].slice(tokenCookie.length+1):null;
}
const now=()=>Math.floor(Date.now()/1000);
export async function handleRequest(req,env,{fetchToken=(url,options)=>globalThis.fetch(url,options),fetchKeys=googlePublicKeys}={}){
 try{
  const c=config(env),url=new URL(req.url);
  if(url.origin!==c.origin)return json({error:'Unavailable'},404);
  if(req.method==='POST'&&['/v1/registered/owner-112','/v1/registered/dell-resume','/v1/registered/held-owner','/v1/registered/enroll','/v1/registered/recover','/v1/registered/check'].includes(url.pathname)){
   try{return json(await registeredRecovery(url.pathname.split('/').pop(),await body(req),{env,one,now,idOk}));}
   catch{return json({error:'Registered recovery unavailable'},403);}
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/renew'){
   try{return json(await renewTestDevice(await body(req),{env,one,now,idOk}));}
   catch{return json({error:'Renewal unavailable'},403);}
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/setup'){
   const b=await body(req);
   if(!deviceAutomationEnabled(env)||Object.keys(b).sort().join(',')!=='deviceChallenge,email'||!secretValid(b.deviceChallenge))
    return json({error:'Setup unavailable'},403);
   const requestId=crypto.randomUUID(),state=randomSecret(),created=now();
   const r=await one(env,`INSERT INTO device_signin_requests(request_id,device_challenge,state_hash,nonce,pkce_verifier,phase,created_at,expires_at,setup_email)
    VALUES(?,?,?,?,?,'created',?,?,?) RETURNING request_id`,requestId,b.deviceChallenge,await sha256(state),randomSecret(),randomSecret(),created,created+600,normalizedEmail(b.email));
   if(r?.request_id!==requestId)return json({error:'Setup unavailable'},409);
   return json({requestId,authorizationUrl:c.origin+'/v1/google/authorize?state='+state,expiresAt:created+600,recoveryAuthorized:false},201);
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/start'){
   const b=await body(req);if(!Object.keys(b).every(k=>['deviceChallenge','enrollmentCode'].includes(k))||!secretValid(b.deviceChallenge)||(b.enrollmentCode!==undefined&&!secretValid(b.enrollmentCode)))return json({error:'Invalid request'},400);
   const enrollmentHash=b.enrollmentCode===undefined?null:await sha256(b.enrollmentCode);
   const requestId=crypto.randomUUID(),state=randomSecret(),nonce=randomSecret(),verifier=randomSecret(),created=now();
   const inserted=await one(env,"INSERT INTO device_signin_requests(request_id,device_challenge,state_hash,nonce,pkce_verifier,phase,created_at,expires_at,enrollment_hash) SELECT ?,?,?,?,?,'created',?,?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM owner_enrollment_invites WHERE invite_hash=? AND consumed_at IS NULL AND expires_at>?) ON CONFLICT(device_challenge) DO NOTHING RETURNING request_id",requestId,b.deviceChallenge,await sha256(state),nonce,verifier,created,created+600,enrollmentHash,enrollmentHash,enrollmentHash,created);
   if(inserted?.request_id!==requestId)return json({error:'Request unavailable'},409);
   return json({requestId,authorizationUrl:c.origin+'/v1/google/authorize?state='+state,expiresAt:created+600,recoveryAuthorized:false},201);
  }
  if(req.method==='GET'&&url.pathname==='/v1/google/authorize'){
   const state=url.searchParams.get('state');
   if(url.searchParams.getAll('state').length!==1||!secretValid(state))return plain('Invalid or expired sign-in request.',400);
   const browser=randomSecret();
   const r=await one(env,"UPDATE device_signin_requests SET phase='browser',browser_hash=? WHERE state_hash=? AND phase='created' AND expires_at>? RETURNING nonce,pkce_verifier",await sha256(browser),await sha256(state),now());
   if(!r)return plain('Invalid or expired sign-in request.',400);
   const google=new URL('https://accounts.google.com/o/oauth2/v2/auth');
   for(const [k,v] of Object.entries({client_id:c.clientId,redirect_uri:c.redirect,response_type:'code',scope:'openid email',state,nonce:r.nonce,code_challenge:await sha256(r.pkce_verifier),code_challenge_method:'S256',prompt:'select_account'}))google.searchParams.set(k,v);
   return new Response(null,{status:302,headers:{...headers,Location:google.href,'Set-Cookie':tokenCookie+'='+browser+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600'}});
  }
  if(req.method==='GET'&&url.pathname==='/v1/google/callback'){
   const state=url.searchParams.get('state'),code=url.searchParams.get('code'),browser=cookie(req);
   if(url.searchParams.getAll('state').length!==1||url.searchParams.getAll('code').length!==1||url.searchParams.has('error')||!secretValid(state)||!secretValid(browser)||typeof code!=='string'||code.length<1||code.length>4096)return plain('Sign-in was not completed. Start a new request.',400);
   // Atomic consumption occurs BEFORE exchanging the code. A crash or a
   // replay cannot reuse the same request to create another device grant.
   const r=await one(env,"UPDATE device_signin_requests SET phase='exchanging' WHERE state_hash=? AND browser_hash=? AND phase='browser' AND expires_at>? RETURNING *",await sha256(state),await sha256(browser),now());
   if(!r)return plain('Sign-in was not completed. Start a new request.',400);
   let pending=false,diagnostic='TOKEN-EXCHANGE';
   try{
    const response=await fetchToken('https://oauth2.googleapis.com/token',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({code,client_id:c.clientId,client_secret:c.secret,redirect_uri:c.redirect,grant_type:'authorization_code',code_verifier:r.pkce_verifier}),signal:AbortSignal.timeout(10000)});
    // Cloudflare compatibility dates before 2026-12-22 may reject redirect:'error'.
    // Manual redirects plus explicit rejection never forward OAuth credentials.
    if(response.status>=300&&response.status<400){diagnostic='TOKEN-REDIRECT-BLOCKED';throw Error('Token exchange redirect rejected.');}
    if(!response.ok){
     // Only fixed provider error categories; never expose provider error descriptions or credentials.
     const failure=await response.json().catch(()=>null);
     if(['invalid_client','invalid_grant','unauthorized_client','redirect_uri_mismatch'].includes(failure?.error))diagnostic='TOKEN-'+failure.error.toUpperCase().replace(/_/g,'-');
     throw Error('Token exchange failed.');
    }
    diagnostic='TOKEN-RESPONSE';
    const raw=await response.text();if(raw.length>65536)throw Error('Token response too large.');
    const token=JSON.parse(raw).id_token;
    diagnostic='IDENTITY-VERIFICATION';
    const identity=await verifyGoogleIdentity(token,{clientId:c.clientId,nonce:r.nonce,fetchKeys});
    if(r.setup_email!=null){
      if(!deviceAutomationEnabled(env)||r.setup_email!==identity.email||r.enrollment_hash!==null)throw Error('Owner differs');
      const queued=await one(env,`UPDATE device_signin_requests SET phase='pending-approval',setup_subject=?,
        nonce='',pkce_verifier='',browser_hash=NULL WHERE request_id=? AND phase='exchanging'
        AND setup_email=? AND expires_at>? AND owner_id IS NULL RETURNING request_id`,
        identity.subject,r.request_id,identity.email,now());
      if(!queued)throw Error('Setup unavailable');
      return plain('Google identity verified. Return to ARS. Your computer still needs independent approval.',200);
    }
    // An invitation is issued out of band by a trusted enrollment authority.
    // The database trigger creates the owner and consumes it atomically.
    if(r.enrollment_hash!==null&&r.enrollment_hash!==undefined){
     diagnostic='ENROLLMENT-CHECK';
     const invitation=await one(env,'SELECT email, expires_at, consumed_at FROM owner_enrollment_invites WHERE invite_hash=?',r.enrollment_hash);
     if(!invitation||invitation.consumed_at!==null||invitation.expires_at<=now()) {diagnostic='ENROLLMENT-UNAVAILABLE';throw Error('Enrollment unavailable.');}
     if(invitation.email!==identity.email){diagnostic='ENROLLMENT-EMAIL-MISMATCH';throw Error('Enrollment unavailable.');}
     diagnostic='ENROLLMENT-WRITE';
     const claimed=await one(env,"INSERT INTO owner_enrollment_claims(invite_hash,request_id,google_subject,email,claimed_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM owner_enrollment_invites WHERE invite_hash=? AND consumed_at IS NULL AND expires_at>? AND email=?) RETURNING request_id",r.enrollment_hash,r.request_id,identity.subject,identity.email,now(),r.enrollment_hash,now(),identity.email);
     if(claimed?.request_id!==r.request_id)throw Error('Enrollment unavailable.');
    }
    // A matching email alone cannot enroll or replace the registered owner.
    diagnostic='OWNER-BINDING';
    const approved=await one(env,"UPDATE device_signin_requests SET phase='pending-approval',owner_id=(SELECT owner_id FROM business_owners WHERE google_subject=? AND email=? AND enabled=1),owner_revision=(SELECT revision FROM business_owners WHERE google_subject=? AND email=? AND enabled=1),nonce='',pkce_verifier='',browser_hash=NULL WHERE request_id=? AND phase='exchanging' AND expires_at>? AND EXISTS(SELECT 1 FROM business_owners WHERE google_subject=? AND email=? AND enabled=1) RETURNING request_id",identity.subject,identity.email,identity.subject,identity.email,r.request_id,now(),identity.subject,identity.email);
    pending=approved?.request_id===r.request_id;
   }catch{/* Never log tokens, OAuth codes, or identity data. */}
   if(!pending)await query(env,"UPDATE device_signin_requests SET phase='denied',nonce='',pkce_verifier='',browser_hash=NULL WHERE request_id=? AND phase='exchanging'",r.request_id).run();
   const next=phoneEnabled(env)&&!r.enrollment_hash?
    'Google identity verified. Return to ARS Distributors and check sign-in status. Use your registered phone for recovery or a device approval code for full device authorization.':
    'Google identity verified. Return to ARS Distributors. Device approval is still required.';
   return plain(pending?next:'Sign-in unavailable. Contact the registered business owner. Reference: ARS-'+diagnostic+'.',pending?200:403);
  }
  // An existing, non-revoked device can issue an approval code only for
  // a pending Google-verified request belonging to the same owner revision.
  // Initial device approval must be provisioned out of band.
  if(req.method==='POST'&&url.pathname==='/v1/device/issue-approval'){
   const b=await body(req);
   if(Object.keys(b).length!==3||!idOk(b.deviceId)||!idOk(b.requestId)||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   const code=randomSecret(),at=now();
   const row=await one(env,"INSERT INTO device_approval_codes(approval_hash,request_id,owner_id,owner_revision,expires_at,issuer_device_id) SELECT ?,r.request_id,r.owner_id,r.owner_revision,MIN(r.expires_at,?),d.device_id FROM device_signin_requests r JOIN authorized_devices d ON d.owner_id=r.owner_id AND d.owner_revision=r.owner_revision JOIN business_owners o ON o.owner_id=r.owner_id AND o.revision=r.owner_revision WHERE r.request_id=? AND r.phase='pending-approval' AND r.expires_at>? AND d.device_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1 ON CONFLICT(request_id) DO NOTHING RETURNING request_id,expires_at",await sha256(code),at+300,b.requestId,at,b.deviceId,await sha256(b.deviceVerifier),at);
   if(!row)return json({error:'Approval unavailable'},403);
   return json({approvalCode:code,requestId:row.request_id,expiresAt:row.expires_at,recoveryAuthorized:false},201);
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/approve'){
   const b=await body(req);
   if(Object.keys(b).length!==3||!idOk(b.requestId)||!secretValid(b.deviceVerifier)||!secretValid(b.approvalCode))return json({error:'Invalid request'},400);
   const deviceId=crypto.randomUUID(),at=now();
   const row=await one(env,"INSERT INTO authorized_devices(device_id,request_id,owner_id,owner_revision,credential_hash,approval_hash,authorized_at,expires_at) SELECT ?,r.request_id,r.owner_id,r.owner_revision,r.device_challenge,a.approval_hash,?,? FROM device_signin_requests r JOIN device_approval_codes a ON a.request_id=r.request_id AND a.owner_id=r.owner_id AND a.owner_revision=r.owner_revision JOIN business_owners o ON o.owner_id=r.owner_id AND o.revision=r.owner_revision WHERE r.request_id=? AND r.device_challenge=? AND r.phase='pending-approval' AND r.expires_at>? AND a.approval_hash=? AND a.consumed_at IS NULL AND a.expires_at>? AND o.enabled=1 AND (a.issuer_device_id IS NULL OR EXISTS(SELECT 1 FROM authorized_devices issuer WHERE issuer.device_id=a.issuer_device_id AND issuer.owner_id=r.owner_id AND issuer.owner_revision=r.owner_revision AND issuer.revoked_at IS NULL AND issuer.expires_at>?)) ON CONFLICT DO NOTHING RETURNING device_id,expires_at",deviceId,at,at+30*86400,b.requestId,await sha256(b.deviceVerifier),at,await sha256(b.approvalCode),at,at);
   if(!row)return json({error:'Approval unavailable'},403);
   return json({deviceId:row.device_id,expiresAt:row.expires_at,deviceAuthorized:true,recoveryAuthorized:false},201);
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/check'){
   const b=await body(req);
   if(Object.keys(b).length!==2||!idOk(b.deviceId)||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   const r=await one(env,"SELECT d.device_id FROM authorized_devices d JOIN business_owners o ON o.owner_id=d.owner_id AND o.revision=d.owner_revision WHERE d.device_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1",b.deviceId,await sha256(b.deviceVerifier),now());
   return r?json({deviceAuthorized:true,recoveryAuthorized:false}):json({deviceAuthorized:false,recoveryAuthorized:false},403);
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/list'){
   const b=await body(req),at=now();
   if(Object.keys(b).length!==2||!idOk(b.deviceId)||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   // Authenticate and scope the listing in one statement. No account lookup
   // by email, and no request identifiers or credentials leave the service.
   const {results}=await query(env,`SELECT d.device_id AS deviceId,d.authorized_at AS authorizedAt,d.expires_at AS expiresAt
    FROM authorized_devices a JOIN business_owners o ON o.owner_id=a.owner_id AND o.revision=a.owner_revision
    JOIN authorized_devices d ON d.owner_id=a.owner_id AND d.owner_revision=a.owner_revision
    WHERE a.device_id=? AND a.credential_hash=? AND a.revoked_at IS NULL AND a.expires_at>? AND o.enabled=1
    AND d.revoked_at IS NULL AND d.expires_at>?
    ORDER BY (d.device_id=a.device_id) DESC,d.authorized_at DESC,d.device_id LIMIT 51`,
    b.deviceId,await sha256(b.deviceVerifier),at,at).all();
   if(!results?.length||results[0].deviceId!==b.deviceId)return json({error:'Listing unavailable'},403);
   return json({devices:results.slice(1,50),more:results.length>50,recoveryAuthorized:false});
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/revoke'){
   const b=await body(req);
   if(Object.keys(b).length!==3||!idOk(b.deviceId)||!idOk(b.targetDeviceId)||b.deviceId===b.targetDeviceId||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   const at=now();
   const r=await one(env,"UPDATE authorized_devices AS target SET revoked_at=? WHERE target.device_id=? AND target.revoked_at IS NULL AND EXISTS(SELECT 1 FROM authorized_devices d JOIN business_owners o ON o.owner_id=d.owner_id AND o.revision=d.owner_revision WHERE d.device_id=? AND d.credential_hash=? AND d.owner_id=target.owner_id AND d.owner_revision=target.owner_revision AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1) RETURNING device_id",at,b.targetDeviceId,b.deviceId,await sha256(b.deviceVerifier),at);
   return r?json({revoked:true,recoveryAuthorized:false}):json({error:'Revocation unavailable'},403);
  }
  // Only a currently authorized device can publish or retrieve the opaque
  // envelope. All checks and owner scoping are part of the SQL statement.
  // These endpoints do not grant Google Drive or POS access.
  if(req.method==='POST'&&['/v1/recovery/context','/v1/recovery/publish','/v1/recovery/read'].includes(url.pathname)){
   const b=await body(req),publish=url.pathname==='/v1/recovery/publish';
   if(Object.keys(b).length!==(publish?3:2)||!idOk(b.deviceId)||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   const credential=await sha256(b.deviceVerifier);
   const scoped=" FROM authorized_devices d JOIN business_owners o ON o.owner_id=d.owner_id AND o.revision=d.owner_revision ";
   const where=" WHERE d.device_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1";
   if(url.pathname==='/v1/recovery/context'){
    const row=await one(env,"SELECT d.owner_id,o.email,CASE WHEN e.owner_id IS NULL THEN 0 ELSE 1 END AS has_envelope"+scoped+"LEFT JOIN owner_recovery_envelopes e ON e.owner_id=d.owner_id"+where,b.deviceId,credential,now());
    const activity=row?await phoneActivity(env,one,b.deviceId,credential,now()).catch(()=>({})):{};
    return row?json({...activity,ownerId:row.owner_id,email:row.email,envelopeExists:row.has_envelope===1,recoveryAuthorized:false}):json({error:'Recovery unavailable'},403);
   }
   let raw,digest;
   if(publish){
    let envelope;try{envelope=validateRecoveryEnvelope(b.envelope);}catch{return json({error:'Invalid encrypted recovery record'},400);}
    raw=JSON.stringify(envelope);digest=await sha256(raw);
    const at=now();
    // An existing envelope can only be retried byte-for-byte; never rotate
    // or overwrite recovery keys from this route.
    await query(env,"INSERT INTO owner_recovery_envelopes(owner_id,envelope,envelope_digest,created_at,created_by_device,owner_revision_at_creation) SELECT d.owner_id,?,?,?,d.device_id,d.owner_revision"+scoped+where+" AND d.owner_id=? ON CONFLICT(owner_id) DO NOTHING",raw,digest,at,b.deviceId,credential,at,envelope.ownerId).run();
   }
   const row=await one(env,"SELECT d.owner_id,e.envelope,e.envelope_digest"+scoped+"JOIN owner_recovery_envelopes e ON e.owner_id=d.owner_id"+where,b.deviceId,credential,now());
   if(!row)return json({error:'Recovery unavailable'},403);
   const envelope=validateRecoveryEnvelope(JSON.parse(row.envelope));
   if(envelope.ownerId!==row.owner_id||await sha256(row.envelope)!==row.envelope_digest)throw Error('Recovery envelope changed.');
   if(publish)return row.envelope===raw&&row.envelope_digest===digest?json({stored:true,envelopeDigest:digest,recoveryAuthorized:false}):json({error:'Existing encrypted recovery record was not replaced'},409);
   return json({envelope,envelopeDigest:row.envelope_digest,recoveryAuthorized:false});
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/status'){
   const b=await body(req);
   if(Object.keys(b).length!==2||!idOk(b.requestId)||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   const r=await one(env,"SELECT d.phase,d.expires_at,CASE WHEN o.enabled=1 AND o.revision=d.owner_revision THEN 1 ELSE 0 END AS current_owner FROM device_signin_requests d LEFT JOIN business_owners o ON o.owner_id=d.owner_id WHERE d.request_id=? AND d.device_challenge=?",b.requestId,await sha256(b.deviceVerifier));
   if(!r)return json({error:'Request unavailable'},404);
   const authorized=await one(env,"SELECT d.device_id,d.expires_at FROM authorized_devices d JOIN business_owners o ON o.owner_id=d.owner_id AND o.revision=d.owner_revision WHERE d.request_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND o.enabled=1",b.requestId,await sha256(b.deviceVerifier),now());
   if(authorized)return json({status:'approved',deviceId:authorized.device_id,expiresAt:authorized.expires_at,deviceAuthorized:true,recoveryAuthorized:false});
   if(deviceAutomationEnabled(env)&&r.phase==='pending-approval'&&r.current_owner!==1&&r.expires_at>now()){
    const setup=await one(env,'SELECT request_id FROM device_signin_requests WHERE request_id=? AND setup_subject IS NOT NULL AND owner_id IS NULL AND expires_at>?',b.requestId,now());
    if(setup)return json({status:'under-review',deviceAuthorized:false,recoveryAuthorized:false});
   }
   const status=r.expires_at<=now()?'expired':r.phase==='pending-approval'?(r.current_owner===1?'pending-approval':'denied'):r.phase==='denied'?'denied':'waiting';
   return json({status,recoveryAuthorized:false,deviceAuthorized:false});
  }
  return json({error:'Unavailable'},404);
 }catch{return json({error:'Account service unavailable'},503);}
}
// Production edge gate: no request reaches D1 or Google when the binding
// is missing, unavailable, or rejects the request. Limits are per edge location.
export async function handleEdgeRequest(req,env,admit=null){
 try{
  const c=config(env),url=new URL(req.url);
  if(url.origin!==c.origin)return json({error:'Unavailable'},404);
  const routes=new Map([
   ['POST /v1/device/setup','sensitive'],['POST /v1/device/renew','sensitive'],
   ['POST /v1/device/start','sensitive'],['GET /v1/google/authorize','sensitive'],['GET /v1/google/callback','sensitive'],
   ['POST /v1/device/issue-approval','sensitive'],['POST /v1/device/approve','sensitive'],['POST /v1/device/revoke','sensitive'],['POST /v1/device/list','sensitive'],
   ['POST /v1/registered/owner-112','sensitive'],['POST /v1/registered/dell-resume','sensitive'],['POST /v1/registered/held-owner','sensitive'],['POST /v1/registered/enroll','sensitive'],['POST /v1/registered/recover','sensitive'],['POST /v1/registered/check','sensitive'],
   ['POST /v1/recovery/publish','sensitive'],['POST /v1/recovery/context','sensitive'],['POST /v1/recovery/read','sensitive'],['POST /v1/device/check','poll'],['POST /v1/device/status','poll']
  ]);
  const group=routes.get(req.method+' '+url.pathname);
  if(!group)return json({error:'Unavailable'},404);
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||ip.length>64||!/^[0-9a-fA-F:.]+$/.test(ip)||typeof env.REQUEST_LIMIT?.limit!=='function'||typeof env.SENSITIVE_LIMIT?.limit!=='function')return json({error:'Account service unavailable'},503);
  const key=await sha256('ars-edge-v1:'+ip);
  const overall=await env.REQUEST_LIMIT.limit({key});
  if(overall?.success!==true)return overall?.success===false?json({error:'Too many requests'},429):json({error:'Account service unavailable'},503);
  if(group==='sensitive'){
   const limited=await env.SENSITIVE_LIMIT.limit({key});
   if(limited?.success!==true)return limited?.success===false?json({error:'Too many requests'},429):json({error:'Account service unavailable'},503);
  }
  if(admit && !await admit())return json({error:'Account service unavailable'},503);
  return await handleRequest(req,env);
 }catch{return json({error:'Account service unavailable'},503);}
}
export default {fetch:(req,env)=>handleEdgeRequest(req,env),async scheduled(_event,env){
 // Retain only short-lived sign-in state. Never delete business owner bindings.
 await env.DB.prepare("DELETE FROM device_signin_requests WHERE expires_at<=?").bind(now()-86400).run();
}};
