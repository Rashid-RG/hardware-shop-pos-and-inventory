import {heldChallenge,resumeChallenge,owner112Challenge} from '../cloud/account-broker/held-challenge.mjs';
// Internal desktop-side client. No browser-facing secrets or POS session grants.
import {randomSecret,secretValid,sha256,normalizedEmail} from '../cloud/account-broker/google-identity.mjs';
import {validateRecoveryEnvelope,openRecoveryKeys,sealRecoveryKeys} from '../cloud/account-broker/recovery-envelope.mjs';
import {accountIdValid,validateAccountCredential} from './windows-account-credentials.mjs';
const clock=()=>Math.floor(Date.now()/1000);
const ownerOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
/**
 * @param {{origin:string,store:{read:(name:string)=>Promise<any>,write:(name:string,value:any)=>Promise<any>},fetcher?:typeof fetch,now?:()=>number,allowed?:()=>boolean,stillCurrent?:()=>Promise<boolean>}} options
 */
export function createAccountBrokerClient({origin,store,fetcher=fetch,now=clock,allowed=()=>true,stillCurrent=async()=>true}){
 const base=new URL(origin);
 if(base.origin!==origin||base.protocol!=='https:'||typeof store?.read!=='function'||typeof store?.write!=='function'||typeof fetcher!=='function')throw Error('Bound account broker client required.');
 async function confirmOwner(){
  if(allowed()!==true)throw Error('Recovery service changed.');
  if(await stillCurrent()!==true)throw Error('Recovery owner changed.');
  if(allowed()!==true)throw Error('Recovery service changed.');
 }
 async function beginDecision({deviceId,expectedEmail,requestDigest,incidentAt,caseAt},builtIn){
   if(!['https://ars-account-broker-staging.e2145286.workers.dev','https://ars-fixture.example'].includes(origin)||
      (builtIn?(caseAt>=now()||now()>=incidentAt+604800):(caseAt+90>=now()||now()>=caseAt+604800)))throw Error('Held owner TEST unavailable.');
   const {d,c}=await boundDevice(deviceId,expectedEmail);
   if(builtIn&&c.owner112!==true)throw Object.assign(Error('Owner TEST disabled.'),{reviewCode:'SERVICE-DISABLED'});
   if(!c.phoneActivity)throw Error('Original phone enrollment required.');
   const verifier=randomSecret();
   const deviceChallenge=await (builtIn?owner112Challenge:resumeChallenge)(deviceId,requestDigest,incidentAt,verifier,caseAt);
   const r=await post('/v1/device/start',{deviceChallenge});
   const url=new URL(r.authorizationUrl);
   if(!accountIdValid(r.requestId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=now()||r.expiresAt>now()+660||
      url.origin!==origin||url.pathname!=='/v1/google/authorize'||url.hash||url.username||url.password||
      [...url.searchParams.keys()].join(',')!=='state'||!secretValid(url.searchParams.get('state')))throw Error('Invalid sign-in.');
   await confirmOwner();
   let used=false;
   return Object.freeze({authorizationUrl:url.href,expiresAt:r.expiresAt,async confirm(otp){
    if(used||r.expiresAt<=now()||typeof otp!=='string'||!/^\d{6}$/.test(otp))throw Error('Fresh sign-in required.');
    used=true;
    const current=await boundDevice(deviceId,expectedEmail);
    if(current.c.ownerId!==c.ownerId||current.d.deviceVerifier!==d.deviceVerifier)throw Error('Device changed.');
    const reply=await post(builtIn?'/v1/registered/owner-112':'/v1/registered/dell-resume',{caseAt,requestId:r.requestId,deviceVerifier:verifier,
     email:c.email,otp,requestDigest,incidentAt,originalId:deviceId,originalVerifier:d.deviceVerifier});
    await confirmOwner();
    if(r.expiresAt<=now()||reply.ownerId!==c.ownerId||reply.email!==c.email||reply.requestId!==r.requestId||
     reply.action!==(builtIn?'reconcile-windows-test-112':'reconcile-dell-test-credit-v1')||reply.requestDigest!==requestDigest||reply.deviceAuthorized!==false||
     !Number.isSafeInteger(reply.expiresAt)||reply.expiresAt<=now()||reply.expiresAt>now()+120||
     Object.keys(reply).sort().join(',')!=='action,deviceAuthorized,email,expiresAt,ownerId,recoveryAuthorized,requestDigest,requestId')
     throw Error('Bound decision unavailable.');
    return Object.freeze({action:reply.action,requestDigest,expiresAt:Math.min(reply.expiresAt,r.expiresAt)});
   }});
 }
 async function post(route,data){
  await confirmOwner();
  if(allowed()!==true)throw Error('Recovery service changed.');
  const r=await fetcher(origin+route,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Account service request unavailable.');
  const text=await r.text();
  if(allowed()!==true)throw Error('Recovery service changed.');
  if(text.length>8192)throw Error('Invalid account service response.');
  const out=JSON.parse(text);
  if(!out||typeof out!=='object'||Array.isArray(out)||out.recoveryAuthorized!==false)throw Error('Unexpected account service authorization.');
  return out;
 }
 async function read(kind,id){
  if(!accountIdValid(id))throw Error('Invalid account credential identifier.');
  const name=kind+'-'+id,r=validateAccountCredential(name,await store.read(name));
  if(r.origin!==origin||r.expiresAt!==undefined&&r.expiresAt<=now())throw Error('Account credential expired or broker changed.');
  return r;
 }
 async function context(auth){
  const r=await post('/v1/recovery/context',auth);
  if(!ownerOk(r.ownerId)||typeof r.envelopeExists!=='boolean')throw Error('Invalid verified owner context.');
  return {...r,email:normalizedEmail(r.email)};
 }
 const credentials=d=>({deviceId:d.id,deviceVerifier:d.deviceVerifier});
 async function boundDevice(deviceId,expectedEmail){
  const d=await read('device',deviceId),auth=credentials(d),c=await context(auth);
  if(c.ownerId!==d.ownerId||c.email!==d.email||c.email!==normalizedEmail(expectedEmail))throw Error('Verified business owner differs.');
  return {d,auth,c};
 }
 // Read through the same broker route a replacement device needs. A missing
 // acknowledgement or unreadable record leaves the original protected retry intact.
 async function publishAndCheck(auth,ownerId,envelope,recoveryCode){
  const raw=JSON.stringify(envelope),digest=await sha256(raw);
  const result=await post('/v1/recovery/publish',{...auth,envelope});
  if(result.stored!==true||result.envelopeDigest!==digest)throw Error('Recovery envelope publication unconfirmed.');
  const copy=await post('/v1/recovery/read',auth);
  const received=validateRecoveryEnvelope(copy.envelope);
  if(copy.envelopeDigest!==digest||JSON.stringify(received)!==raw)throw Error('Recovery copy differs from the original.');
  await openRecoveryKeys(received,{ownerId,recoveryCode});
  return Object.freeze({stored:true,envelopeDigest:digest,readBackVerified:true});
 }
 return Object.freeze({
  /** @param {{enrollmentCode?:string,setupEmail?:string}} [options] */
  async start({enrollmentCode,setupEmail}={}){
   if(setupEmail!==undefined&&enrollmentCode!==undefined)throw Error('Conflicting setup methods.');
   if(enrollmentCode!==undefined&&!secretValid(enrollmentCode))throw Error('Invalid enrollment code.');
   const deviceVerifier=randomSecret(),r=await post(setupEmail===undefined?'/v1/device/start':'/v1/device/setup',{...(setupEmail===undefined?{}:{email:normalizedEmail(setupEmail)}),deviceChallenge:await sha256(deviceVerifier),...(enrollmentCode!==undefined?{enrollmentCode}:{})});
   const url=new URL(r.authorizationUrl);
   if(!accountIdValid(r.requestId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=now()||r.expiresAt>now()+660||url.origin!==origin||url.pathname!=='/v1/google/authorize'||url.hash||url.username||url.password||[...url.searchParams.keys()].join(',')!=='state'||!secretValid(url.searchParams.get('state')))throw Error('Invalid browser authorization.');
   await confirmOwner();
   await store.write('pending-'+r.requestId,{schema:1,kind:'pending',id:r.requestId,origin,deviceVerifier,expiresAt:r.expiresAt});
   return Object.freeze({requestId:r.requestId,authorizationUrl:url.href,expiresAt:r.expiresAt});
  },
  async status(requestId){
   const p=await read('pending',requestId),r=await post('/v1/device/status',{requestId,deviceVerifier:p.deviceVerifier});
   if(!['waiting','pending-approval','denied','expired','approved','under-review'].includes(r.status))throw Error('Unknown account status.');
   return Object.freeze({status:r.status});
  },
  /** @param {{requestId:string,approvalCode?:string,expectedEmail:string}} request */
  async approve({requestId,approvalCode,expectedEmail}){
   const email=normalizedEmail(expectedEmail),p=await read('pending',requestId);
   if(approvalCode!==undefined&&!secretValid(approvalCode))throw Error('Invalid approval code.');
   const base={requestId,deviceVerifier:p.deviceVerifier};
   // A previously consumed code may have lost its response. Status can
   // retrieve the approved device identity using the same verifier.
   let r=await post('/v1/device/status',base);
   if(r.status!=='approved'){
    if(!approvalCode||r.status!=='pending-approval')throw Error('Device approval unavailable.');
    r=await post('/v1/device/approve',{...base,approvalCode});
   }
   if(r.deviceAuthorized!==true||!accountIdValid(r.deviceId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=now()||r.expiresAt>now()+31*86400)throw Error('Invalid device approval.');
   const c=await context({deviceId:r.deviceId,deviceVerifier:p.deviceVerifier});
   if(c.email!==email)throw Error('Verified business owner differs.');
   await confirmOwner();
   await store.write('device-'+r.deviceId,{schema:1,kind:'device',id:r.deviceId,origin,deviceVerifier:p.deviceVerifier,expiresAt:r.expiresAt,ownerId:c.ownerId,email:c.email});
   return Object.freeze({deviceId:r.deviceId,ownerId:c.ownerId,email:c.email,expiresAt:r.expiresAt,envelopeExists:c.envelopeExists});
  },
  async renewDevice({deviceId,expectedEmail}){
   const {d,auth}=await boundDevice(deviceId,expectedEmail);
   const at=now();
   if(d.expiresAt<=at||d.expiresAt>at+7*86400)throw Error('Outside renewal period.');
   const result=await post('/v1/device/renew',{...auth,ownerId:d.ownerId,email:d.email,expiresAt:d.expiresAt});
   if(!accountIdValid(result.receiptId)||result.deviceId!==deviceId||result.previousExpiry!==d.expiresAt||
      !Number.isSafeInteger(result.expiresAt)||result.expiresAt<=d.expiresAt||result.expiresAt>now()+30*86400+600)
    throw Error('Invalid renewal receipt.');
   const current=await context(auth);
   if(current.ownerId!==d.ownerId||current.email!==d.email)throw Error('Owner changed.');
   await confirmOwner();
   if(d.expiresAt<=now())throw Error('Original authorization expired.');
   const name='lease-'+result.receiptId;
   const receipt=validateAccountCredential(name,{schema:1,kind:'lease',id:result.receiptId,origin,deviceId,
    ownerId:d.ownerId,email:d.email,previousExpiry:d.expiresAt,expiresAt:result.expiresAt});
   await store.write(name,receipt);
   const stored=validateAccountCredential(name,await store.read(name));
   if(Object.keys(receipt).some(k=>stored[k]!==receipt[k]))throw Error('Receipt differs.');
   await confirmOwner();
   return {deviceId,expiresAt:receipt.expiresAt};
  },
  async inspectDevice({deviceId,expectedEmail}){
   const {d,c}=await boundDevice(deviceId,expectedEmail);
   const a=c.phoneActivity;
   const validTime=value=>value===null||Number.isSafeInteger(value)&&value>0&&value<=now()+600;
   const activity=a&&validTime(a.lastAttempt)&&validTime(a.lastClaim)?{phoneActivity:{lastAttempt:a.lastAttempt,lastClaim:a.lastClaim}}:{};
   return Object.freeze({deviceId:d.id,ownerId:c.ownerId,email:c.email,expiresAt:d.expiresAt,envelopeExists:c.envelopeExists,...activity});
  },
  async listOtherDevices({deviceId,expectedEmail}){
   const {auth}=await boundDevice(deviceId,expectedEmail);
   const r=await post('/v1/device/list',auth);
   if(!Array.isArray(r.devices)||r.devices.length>49||typeof r.more!=='boolean')throw Error('Invalid device list.');
   const seen=new Set([deviceId]);
   const devices=r.devices.map(item=>{
    const {deviceId:id,authorizedAt,expiresAt}=item;
    if(!accountIdValid(id)||seen.has(id)||!Number.isSafeInteger(authorizedAt)||authorizedAt<=0||
       !Number.isSafeInteger(expiresAt)||expiresAt<=authorizedAt||expiresAt<=now()||expiresAt>now()+31*86400)
     throw Error('Invalid device record.');
    seen.add(id);
    return {deviceId:id,authorizedAt,expiresAt};
   });
   return {devices,more:r.more};
  },
  async revokeDevice({deviceId,expectedEmail,targetDeviceId,stillCurrent}){
   if(!accountIdValid(targetDeviceId)||targetDeviceId===deviceId||typeof stillCurrent!=='function')
    throw Error('Choose a different approved device.');
   const {auth}=await boundDevice(deviceId,expectedEmail);
   if(await stillCurrent()!==true)throw Error('Owner changed.');
   const r=await post('/v1/device/revoke',{...auth,targetDeviceId});
   if(r.revoked!==true)throw Error('Device revocation unconfirmed.');
   return {revoked:true,targetDeviceId};
  },
  async issueApproval({deviceId,expectedEmail,requestId}){
   if(!accountIdValid(requestId))throw Error('Invalid pending request.');
   const {auth}=await boundDevice(deviceId,expectedEmail);
   const r=await post('/v1/device/issue-approval',{...auth,requestId});
   if(r.requestId!==requestId||!secretValid(r.approvalCode)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=now()||r.expiresAt>now()+360)throw Error('Invalid device approval.');
   return {approvalCode:r.approvalCode,expiresAt:r.expiresAt};
  },
  async publishEnvelope({deviceId,expectedEmail,envelope,recoveryCode}){
   const {auth,c}=await boundDevice(deviceId,expectedEmail),e=validateRecoveryEnvelope(envelope);
   // Verify the code locally before publishing any immutable ciphertext.
   await openRecoveryKeys(e,{ownerId:c.ownerId,recoveryCode});
   await confirmOwner();
   await store.write('recovery-'+deviceId,{schema:1,kind:'recovery',id:deviceId,origin,ownerId:c.ownerId,recoveryCode,envelope:e});
   return publishAndCheck(auth,c.ownerId,e,recoveryCode);
  },
  async retryEnvelopePublication({deviceId,expectedEmail}){
   const {auth,c}=await boundDevice(deviceId,expectedEmail),saved=await read('recovery',deviceId);
   if(saved.ownerId!==c.ownerId)throw Error('Protected recovery owner differs.');
   const e=validateRecoveryEnvelope(saved.envelope);
   await openRecoveryKeys(e,{ownerId:c.ownerId,recoveryCode:saved.recoveryCode});
   return publishAndCheck(auth,c.ownerId,e,saved.recoveryCode);
  },
  async prepareEnvelope({deviceId,expectedEmail,recoveryCode,password,salt,driveAccountId}){
   const {c}=await boundDevice(deviceId,expectedEmail);
   if(c.envelopeExists)throw Error('Existing recovery record must be preserved.');
   return sealRecoveryKeys({ownerId:c.ownerId,recoveryCode,password,salt,driveAccountId});
  },
  async enrollRegistered({deviceId,expectedEmail,seed,otp,password,salt,driveAccountId}){
   const {auth,c}=await boundDevice(deviceId,expectedEmail);
   // A separate service-managed copy. Never send the user's offline recovery code.
   const recoveryCode=randomSecret();
   const envelope=await sealRecoveryKeys({ownerId:c.ownerId,recoveryCode,password,salt,driveAccountId});
   const r=await post('/v1/registered/enroll',{...auth,email:c.email,seed,otp,recoveryCode,envelope});
   if(r.enrolled!==true||r.deviceAuthorized!==false||r.ownerId!==c.ownerId||r.email!==c.email)throw Error('Enrollment unconfirmed.');
   await confirmOwner();
   return {enrolled:true,operationalRecoveryAuthorized:false};
  },
  // TEST observation only. No key request, no pending device persisted,
  // no IPC transfer of credentials, and no reusable authorization receipt.
  async beginHeldOwnerReview({deviceId,expectedEmail,requestDigest,incidentAt}){
   if(!['https://ars-account-broker-staging.e2145286.workers.dev','https://ars-fixture.example'].includes(origin)||
      incidentAt>=now())throw Error('Held owner TEST unavailable.');
   const {d,c}=await boundDevice(deviceId,expectedEmail);
   if(!c.phoneActivity)throw Error('Original phone enrollment required.');
   const verifier=randomSecret();
   const deviceChallenge=await heldChallenge(deviceId,requestDigest,incidentAt,verifier);
   const r=await post('/v1/device/start',{deviceChallenge});
   const url=new URL(r.authorizationUrl);
   if(!accountIdValid(r.requestId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=now()||r.expiresAt>now()+660||
      url.origin!==origin||url.pathname!=='/v1/google/authorize'||url.hash||url.username||url.password||
      [...url.searchParams.keys()].join(',')!=='state'||!secretValid(url.searchParams.get('state')))throw Error('Invalid sign-in.');
   await confirmOwner();
   let used=false;
   return Object.freeze({authorizationUrl:url.href,expiresAt:r.expiresAt,async confirm(otp){
    if(used||r.expiresAt<=now()||typeof otp!=='string'||!/^\d{6}$/.test(otp))throw Error('Fresh sign-in required.');
    used=true;
    const current=await boundDevice(deviceId,expectedEmail);
    if(current.c.ownerId!==c.ownerId||current.d.deviceVerifier!==d.deviceVerifier)throw Error('Device changed.');
    const reply=await post('/v1/registered/held-owner',{requestId:r.requestId,deviceVerifier:verifier,
     email:c.email,otp,requestDigest,incidentAt,originalId:deviceId,originalVerifier:d.deviceVerifier});
    await confirmOwner();
    if(r.expiresAt<=now()||reply.ownerId!==c.ownerId||reply.email!==c.email||reply.ownerVerified!==true||
     reply.requestDigest!==requestDigest||reply.deviceAuthorized!==false||reply.operationalRecoveryAuthorized!==false||
     Object.keys(reply).sort().join(',')!=='deviceAuthorized,email,operationalRecoveryAuthorized,ownerId,ownerVerified,recoveryAuthorized,requestDigest')
     throw Error('Held owner confirmation unavailable.');
    return Object.freeze({ownerVerified:true,requestDigest,operationalRecoveryAuthorized:false});
   }});
  },
  // Direct single-use TEST decision, never returned to an IPC caller.
  beginDellResume(input){return beginDecision(input,false);},
  async checkOwner112({deviceId,expectedEmail}){
   if(!['https://ars-account-broker-staging.e2145286.workers.dev','https://ars-fixture.example'].includes(origin))throw Error('Owner TEST unavailable.');
   const {c}=await boundDevice(deviceId,expectedEmail);
   if(!c.phoneActivity||c.owner112!==true)throw Object.assign(Error('Owner TEST disabled.'),{reviewCode:'SERVICE-DISABLED'});
   return Object.freeze({available:true,operationalReady:false});
  },
  beginOwner112(input){return beginDecision(input,true);},
  async recoverRegistered({requestId,expectedEmail,otp}){
   const p=await read('pending',requestId);
   const auth={requestId,deviceVerifier:p.deviceVerifier,email:normalizedEmail(expectedEmail)};
   const r=await post('/v1/registered/recover',{...auth,otp});
   if(!ownerOk(r.ownerId)||r.email!==auth.email||r.deviceAuthorized!==false)throw Error('Registered account differs.');
   const keys=await openRecoveryKeys(r.envelope,{ownerId:r.ownerId,recoveryCode:r.recoveryCode});
   const check=async()=>{
    if(p.expiresAt<=now())return false;
    const current=await post('/v1/registered/check',auth);
    await confirmOwner();
    return current.current===true&&current.ownerId===r.ownerId&&current.email===auth.email&&current.deviceAuthorized===false&&p.expiresAt>now();
   };
   if(!await check())throw Error('Recovery request changed.');
   return {keys,check};
  },
  async recoverKeys({deviceId,expectedEmail,recoveryCode}){
   const {auth,c}=await boundDevice(deviceId,expectedEmail);
   const r=await post('/v1/recovery/read',auth),e=validateRecoveryEnvelope(r.envelope);
   if(r.envelopeDigest!==await sha256(JSON.stringify(e)))throw Error('Recovery envelope digest differs.');
   const keys=await openRecoveryKeys(e,{ownerId:c.ownerId,recoveryCode});
   await confirmOwner();
   return keys;
  }
 });
}
