import {randomSecret,secretValid,sha256,verifyGoogleIdentity,googlePublicKeys} from './google-identity.mjs';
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
export async function handleRequest(req,env,{fetchToken=fetch,fetchKeys=googlePublicKeys}={}){
 try{
  const c=config(env),url=new URL(req.url);
  if(url.origin!==c.origin)return json({error:'Unavailable'},404);
  if(req.method==='POST'&&url.pathname==='/v1/device/start'){
   const b=await body(req);if(Object.keys(b).length!==1||!secretValid(b.deviceChallenge))return json({error:'Invalid request'},400);
   const requestId=crypto.randomUUID(),state=randomSecret(),nonce=randomSecret(),verifier=randomSecret(),created=now();
   const inserted=await one(env,"INSERT INTO device_signin_requests(request_id,device_challenge,state_hash,nonce,pkce_verifier,phase,created_at,expires_at) VALUES(?,?,?,?,?,'created',?,?) ON CONFLICT(device_challenge) DO NOTHING RETURNING request_id",requestId,b.deviceChallenge,await sha256(state),nonce,verifier,created,created+600);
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
   const r=await one(env,"UPDATE device_signin_requests SET phase='exchanging' WHERE state_hash=? AND browser_hash=? AND phase='browser' AND expires_at>? RETURNING request_id,nonce,pkce_verifier",await sha256(state),await sha256(browser),now());
   if(!r)return plain('Sign-in was not completed. Start a new request.',400);
   let pending=false;
   try{
    const response=await fetchToken('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({code,client_id:c.clientId,client_secret:c.secret,redirect_uri:c.redirect,grant_type:'authorization_code',code_verifier:r.pkce_verifier}),signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('Token exchange failed.');
    const raw=await response.text();if(raw.length>65536)throw Error('Token response too large.');
    const identity=await verifyGoogleIdentity(JSON.parse(raw).id_token,{clientId:c.clientId,nonce:r.nonce,fetchKeys});
    // A matching email alone cannot enroll or replace the registered owner.
    const approved=await one(env,"UPDATE device_signin_requests SET phase='pending-approval',owner_id=(SELECT owner_id FROM business_owners WHERE google_subject=? AND email=? AND enabled=1),owner_revision=(SELECT revision FROM business_owners WHERE google_subject=? AND email=? AND enabled=1),nonce='',pkce_verifier='',browser_hash=NULL WHERE request_id=? AND phase='exchanging' AND expires_at>? AND EXISTS(SELECT 1 FROM business_owners WHERE google_subject=? AND email=? AND enabled=1) RETURNING request_id",identity.subject,identity.email,identity.subject,identity.email,r.request_id,now(),identity.subject,identity.email);
    pending=approved?.request_id===r.request_id;
   }catch{/* Never log tokens, OAuth codes, or identity data. */}
   if(!pending)await query(env,"UPDATE device_signin_requests SET phase='denied',nonce='',pkce_verifier='',browser_hash=NULL WHERE request_id=? AND phase='exchanging'",r.request_id).run();
   return plain(pending?'Google identity verified. Return to ARS Distributors. Device approval is still required.':'Sign-in unavailable. Contact the registered business owner.',pending?200:403);
  }
  if(req.method==='POST'&&url.pathname==='/v1/device/status'){
   const b=await body(req);
   if(Object.keys(b).length!==2||!idOk(b.requestId)||!secretValid(b.deviceVerifier))return json({error:'Invalid request'},400);
   const r=await one(env,"SELECT d.phase,d.expires_at,CASE WHEN o.enabled=1 AND o.revision=d.owner_revision THEN 1 ELSE 0 END AS current_owner FROM device_signin_requests d LEFT JOIN business_owners o ON o.owner_id=d.owner_id WHERE d.request_id=? AND d.device_challenge=?",b.requestId,await sha256(b.deviceVerifier));
   if(!r)return json({error:'Request unavailable'},404);
   const status=r.expires_at<=now()?'expired':r.phase==='pending-approval'?(r.current_owner===1?'pending-approval':'denied'):r.phase==='denied'?'denied':'waiting';
   return json({status,recoveryAuthorized:false,deviceAuthorized:false});
  }
  return json({error:'Unavailable'},404);
 }catch{return json({error:'Account service unavailable'},503);}
}
export default {fetch:(req,env)=>handleRequest(req,env),async scheduled(_event,env){
 // Retain only short-lived sign-in state. Never delete business owner bindings.
 await env.DB.prepare("DELETE FROM device_signin_requests WHERE expires_at<=?").bind(now()-86400).run();
}};
