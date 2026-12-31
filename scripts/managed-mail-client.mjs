// Server-side Windows client foundation. No browser or renderer access to
// credentials. No production activation or outbox scheduling in this module.
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {accountIdValid,validateAccountCredential} from './windows-account-credentials.mjs';
import {resolveManagedCredential} from './managed-mail-renewal-client.mjs';

const kinds=new Set(['registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary']);
const selfService=r=>r.ownerId==='self_'+r.installationId&&accountIdValid(r.installationId);
const bound=(a,b)=>a.origin===b.origin&&a.ownerId===b.ownerId&&a.installationId===b.installationId&&a.email===b.email;
export function createManagedMailClient({origin,store,fetcher=globalThis.fetch,renewalEnabled=false,renewalAllowed=()=>true}){
 const url=new URL(origin);
 if(url.protocol!=='https:'||url.origin!==origin||typeof store?.read!=='function'||typeof store?.write!=='function'||typeof fetcher!=='function')throw Error('Bound managed email client required.');
 async function read(kind,id){
  if(!accountIdValid(id))throw Error('Invalid protected mail record identifier.');
  const name=kind+'-'+id,record=validateAccountCredential(name,await store.read(name));
  if(record.origin!==origin)throw Error('Mail service origin changed.');
  return record;
 }
 async function post(route,record,body){
  try{
   const response=await fetcher(origin+route,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+record.token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(route==='/v1/customer-notifications/customer-invoice'?60000:30000)});
   const reader=response.body?.getReader();
   if(!reader)throw Error('Response unavailable.');
   let total=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true});
   try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>8192){await reader.cancel();throw Error('Response too large.');}text+=decoder.decode(value,{stream:true});}}finally{reader.releaseLock();}
   const data=JSON.parse(text+decoder.decode());
   if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid response.');
   return {status:response.status,data};
  }catch{return {status:0,data:null};}
 }
 async function probe(record,scope){
  const signup=selfService(record);
  if(signup&&scope!=='owner-proof')return {authorized:false,httpStatus:0};
  const r=await post(signup?'/v1/owner-signup/status':'/v1/installation/status',record,{});
  const d=r.data;
  const authorized=r.status===200&&d?.state==='authorized'&&d.scope===scope&&d.ownerId===record.ownerId&&d.installationId===record.installationId&&d.email===record.email&&Number.isSafeInteger(d.revision)&&d.revision>0;
  return {authorized,httpStatus:signup&&r.status===409&&d?.state==='not-confirmed'?401:r.status===401&&d?.state!=='unauthorized'?0:r.status,revision:authorized?d.revision:null,expiresAt:authorized?d.expiresAt:null};
 }
 async function status(record,scope){return (await probe(record,scope)).authorized;}
 async function ownerProof(root,renew=false){
  if(!selfService(root))return null;
  return resolveManagedCredential({root,store,read,renew,allowed:renewalAllowed,
   probe:record=>probe(record,'owner-proof'),
   rotate:(old,next)=>post('/v1/owner-signup/renew',old,{nextToken:next.token})});
 }
 async function resolve(root,renew){
  if(selfService(root))return null;
  return resolveManagedCredential({root,store,read,probe:record=>probe(record,'notifications'),rotate:(old,next)=>post('/v1/installation/renew',old,{nextToken:next.token}),renew,allowed:renewalAllowed});
 }
 async function invoiceRecord(root){
  const matches=(await store.listMailNext()).filter(r=>r.ownerId===root.ownerId&&r.installationId!==root.installationId&&r.origin===origin&&r.email===root.email);
  if(matches.length>1)throw Error('Ambiguous invoice device.');
  if(!matches.length)return null;
  const record=await read('mailnext',matches[0].id);
  if(!bound(matches[0],record)||record.installationId!==record.id||record.challengeId!==root.id||record.token===root.token)throw Error('Invoice device differs.');
  return record;
 }
 async function customerAccess(record){
  if(!selfService(record))return resolve(record,false);
  if(!await ownerProof(record))return null;
  const invoice=await invoiceRecord(record);
  return invoice?resolve(invoice,false):null;
 }
 const locks=new Set();
 async function exclusively(id,operation){
  if(locks.has(id))return {state:'busy'};
  locks.add(id);try{return await operation();}finally{locks.delete(id);}
 }
 return Object.freeze({
  // The invitation package comes from trusted administration, not a
  // renderer or a self-issued registration form. Persist the client-generated
  // token before redemption so loss of the response cannot lose the device.
  async redeemInvitation({invite,ownerId,installationId,email,expectedEmail}){
   if(typeof invite!=='string'||!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(invite)||!accountIdValid(installationId)||email!==expectedEmail)throw Error('Invalid trusted invitation.');
   return exclusively(installationId,async()=>{
    const id=installationId,name='mailbootstrap-'+id;
    const expected={schema:1,kind:'mailbootstrap',id,origin,ownerId,installationId,email};
    let record;
    try{record=await read('mailbootstrap',id);}catch{
     await store.write(name,validateAccountCredential(name,{...expected,token:randomBytes(32).toString('base64url')}));
     record=await read('mailbootstrap',id);
    }
    if(Object.keys(expected).some(k=>record[k]!==expected[k])||record.token===invite)throw Error('Protected invitation identity differs.');
    if(await status(record,'verification'))return {state:'retained',recordId:id};
    await post('/v1/enrollment/redeem',{token:invite},{bootstrapToken:record.token});
    // The receipt is not proof. Only the authoritative, exact retained
    // credential status establishes enrollment, including lost responses.
    if(await status(record,'verification'))return {state:'retained',recordId:id};
    return {state:'held-for-review'};
   });
  },
  // The provisioning authority, not the registration form, supplies identity.
  async retainBootstrap(record){
   const r=validateAccountCredential('mailbootstrap-'+record.id,record);
   if(r.kind!=='mailbootstrap'||r.origin!==origin||!await status(r,'verification'))throw Error('Bootstrap identity unavailable.');
   await store.write('mailbootstrap-'+r.id,r);
   return {state:'retained',recordId:r.id};
  },
  async prepareSignup(id,email){
   if(!accountIdValid(id))throw Error('Invalid setup identity.');
   const name='mailbootstrap-'+id;
   const expected={schema:1,kind:'mailbootstrap',id,origin,ownerId:'self_'+id,installationId:id,email};
   let record;
   try{record=await read('mailbootstrap',id);}catch{
    await store.write(name,validateAccountCredential(name,{...expected,token:randomBytes(32).toString('base64url')}));
    record=await read('mailbootstrap',id);
   }
   if(!bound(expected,record))throw Error('Existing mail identity differs.');
  },
  async requestVerification(recordId){
   return exclusively(recordId,async()=>{
    const record=await read('mailbootstrap',recordId);
    if(selfService(record)){
     const r=await post('/v1/owner-signup/request',record,{email:record.email,installationId:record.installationId});
     return r.status===200&&r.data?.state==='pending'&&accountIdValid(r.data.challengeId)
      ?{state:'uncertain',challengeId:r.data.challengeId}:{state:'held-for-review'};
    }
    if(!await status(record,'verification'))return {state:'unavailable'};
    const r=await post('/v1/verification/request',record,{});
    if((r.status===200&&r.data?.state==='accepted'||r.status===202&&r.data?.state==='uncertain')&&accountIdValid(r.data.challengeId))return {state:r.data.state,challengeId:r.data.challengeId};
    return {state:'held-for-review'};
   });
  },
  async confirmVerification({recordId,challengeId,code}){
   if(!accountIdValid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Invalid verification input.');
   return exclusively(recordId,async()=>{
    const bootstrap=await read('mailbootstrap',recordId),signup=selfService(bootstrap);
    // One pending replacement per signup installation, even after resends.
    // The relay binds the OTP to each new challenge independently.
    const credentialId=signup?recordId:challengeId,name='mailnext-'+credentialId;
    const scope=signup?'owner-proof':'notifications';
    let next;
    try{next=await read('mailnext',credentialId);}catch{
     // CreateNew storage refuses replacement or damaged existing records.
     // A response must never be sent before the new token is durably retained.
     next={schema:1,kind:'mailnext',id:credentialId,origin,ownerId:bootstrap.ownerId,email:bootstrap.email,installationId:bootstrap.installationId,token:randomBytes(32).toString('base64url'),challengeId};
     await store.write(name,next);
     next=await read('mailnext',credentialId);
    }
    if(!bound(bootstrap,next)||(!signup&&next.challengeId!==challengeId)||next.token===bootstrap.token)throw Error('Protected mail identity differs.');
    if(await status(next,scope))return {state:'verified',credentialId};
    if(!signup&&!await status(bootstrap,'verification'))return {state:'held-for-review'};
    const r=await post(signup?'/v1/owner-signup/confirm':'/v1/verification/confirm',bootstrap,{
     challengeId,code,nextToken:next.token,...(signup?{email:bootstrap.email,installationId:bootstrap.installationId}:{})
    });
    // Never trust a confirmation response alone. Reconcile using the
    // replacement credential, even if the response was lost.
    if(await status(next,scope))return {state:'verified',credentialId};
    return {state:r.status===409&&r.data?.state==='not-confirmed'?'not-confirmed':'held-for-review'};
   });
  },
  // Owner messages use a separate protected record. The customer invoice
  // credential cannot be substituted, even if both addresses match.
  async ownerChannel(binding,id,enroll=false){
   if(!accountIdValid(id)||id===binding.credentialId||!renewalAllowed())return null;
   const root=await read('mailnext',binding.credentialId);
   if(!selfService(root)||root.ownerId!==binding.ownerId||root.email!==binding.email||
      root.installationId!==binding.installationId)return null;
   const proof=await ownerProof(root,true);
   const device=await invoiceRecord(root);
   if(!proof||!device||device.id===id||!renewalAllowed())return null;
   const approved=await resolve(device,true);
   if(!approved||!renewalAllowed())return null;
   const name='mailbootstrap-'+id;
   const expected={schema:1,kind:'mailbootstrap',id,origin,ownerId:root.ownerId,installationId:id,email:root.email};
   let record;
   try{record=await read('mailbootstrap',id);}catch{
    if(!enroll||!renewalAllowed())return null;
    await store.write(name,validateAccountCredential(name,{...expected,token:randomBytes(32).toString('base64url')}));
    record=await read('mailbootstrap',id);
   }
   if(!bound(expected,record)||record.token===proof.token||record.token===approved.token)return null;
   let current=await resolve(record,true);
   if(!current&&enroll&&renewalAllowed()){
    await post('/v1/owner-signup/notifications',proof,{deviceId:id,invoiceToken:approved.token,nextToken:record.token});
    current=await resolve(record,false);
   }
   if(!current||!renewalAllowed())return null;
   return Object.freeze({
    async inspectCredential(key,email){
     if(key!==id||email!==root.email||!renewalAllowed()||!await resolve(record,false))return {state:'unavailable'};
     return {state:'authorized',ownerId:record.ownerId,installationId:id};
    },
    async submitNotification({credentialId,expectedEmail,expectedOwnerId,expectedInstallationId,kind,snapshot}){
     if(!renewalAllowed()||credentialId!==id||expectedInstallationId!==id||expectedOwnerId!==root.ownerId||
        expectedEmail!==root.email||kind==='registration-welcome'||!kinds.has(kind))return {state:'not-submitted'};
     const response=await post('/v1/notifications/'+kind,current,snapshot);
     return {state:response.status===200&&response.data?.state==='accepted'?'accepted':'held-for-review'};
    }
   });
  },
  async invoiceReview(binding,request=false){
   return exclusively(binding.credentialId,async()=>{
    const root=await read('mailnext',binding.credentialId);
    if(!selfService(root)||root.ownerId!==binding.ownerId||root.email!==binding.email||root.installationId!==binding.installationId||!renewalAllowed())return {state:'unavailable'};
    let invoice=await invoiceRecord(root);
    if(!invoice&&!request)return {state:'off'};
    const proof=await ownerProof(root);
    if(!proof||!renewalAllowed())return {state:'unavailable'};
    if(!invoice){
     const id=randomUUID(),name='mailnext-'+id;
     await store.write(name,validateAccountCredential(name,{...root,id,installationId:id,challengeId:root.id,token:randomBytes(32).toString('base64url')}));
     invoice=await invoiceRecord(root);
    }
    if(!invoice||!renewalAllowed())return {state:'unavailable'};
    if(await resolve(invoice,true))return {state:'approved'};
    if(!request||!renewalAllowed())return {state:'unconfirmed'};
    const result=await post('/v1/owner-signup/invoice-review',proof,{deviceId:invoice.id,nextToken:invoice.token});
    if(!renewalAllowed())return {state:'unavailable'};
    if(result.status===200&&result.data?.state==='pending')return {state:'pending'};
    // A lost response can follow a committed approval. Require an independent
    // device probe even when the approval endpoint reports success.
    if(await resolve(invoice,true)&&renewalAllowed())return {state:'approved'};
    return {state:'unconfirmed'};
   });
  },
  async renewOwnerProof(binding){
   const {credentialId,email,installationId,ownerId}=binding;
   return exclusively(credentialId,async()=>{
    const root=await read('mailnext',credentialId);
    if(!selfService(root)||root.email!==email||root.ownerId!==ownerId||root.installationId!==installationId||!renewalAllowed())return {state:'unavailable'};
    const active=await ownerProof(root,true);
    if(!active||!renewalAllowed())return {state:'unavailable'};
    const check=await probe(active,'owner-proof');
    if(!check.authorized||!Number.isSafeInteger(check.expiresAt)||!renewalAllowed())return {state:'unavailable'};
    return {state:check.expiresAt<=Math.floor(Date.now()/1000)+604800?'due':'current',expiresAt:check.expiresAt};
   });
  },
  async inspectCredential(credentialId,expectedEmail){
   const record=await read('mailnext',credentialId);
   if(record.email!==expectedEmail||!(selfService(record)?await ownerProof(record):await resolve(record,renewalEnabled)))return {state:'unavailable'};
   return {state:'authorized',ownerId:record.ownerId,installationId:record.installationId};
  },
  // Only the reviewed invoice device may submit a saved customer address
  // for invoice enrollment. Existing notification paths accept address proofs only.
  async customerVerification({credentialId,expectedEmail,expectedOwnerId,expectedInstallationId,shopId,customerId,preferenceRevision,customerEmail,operation,challengeId,code,stillCurrent,invoiceConsent=false}){
   const link=operation==='invite'||operation==='check-link';
   if(link&&(!invoiceConsent||!accountIdValid(challengeId)))return {state:'held-for-review'};
   if(!link&&!['request','confirm','inspect'].includes(operation)||!accountIdValid(preferenceRevision)||!['shopId','customerId'].every(k=>typeof ({shopId,customerId})[k]==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(({shopId,customerId})[k]))||customerId==='cust-walkin'||typeof customerEmail!=='string'||!customerEmail||typeof stillCurrent!=='function'||(operation==='confirm'&&(!accountIdValid(challengeId)||typeof code!=='string'||!/^[0-9]{6}$/.test(code))))return {state:'held-for-review'};
   return exclusively(credentialId,async()=>{
    try{
     const record=await read('mailnext',credentialId);
     if(record.email!==expectedEmail||record.ownerId!==expectedOwnerId||record.installationId!==expectedInstallationId||!await stillCurrent())return {state:'held-for-review'};
     const active=await customerAccess(record);
     if(!active||!renewalAllowed()||!await stillCurrent())return {state:'held-for-review'};
     const body={shopId,customerId,preferenceRevision,addressProof:createHash('sha256').update(JSON.stringify(['ARS customer address v1',customerEmail])).digest('hex')};
     const inspect=async()=>{
      const r=await post('/v1/customer-verification/status',active,body),d=r.data;
      return r.status===200&&d?.state==='authorized'&&Object.keys(body).every(k=>d[k]===body[k])&&typeof d.verified==='boolean'?d:null;
     };
     if(link){
      if(!selfService(record))return {state:'held-for-review'};
      // Recover a lost request response using the same device-generated ID.
      const prior=await inspect();
      if(!await stillCurrent()||!renewalAllowed())return {state:'held-for-review'};
      if(prior?.challengeId===challengeId)return {state:prior.verified?'verified':'waiting',challengeId};
      if(operation==='check-link'||prior?.verified)return {state:'held-for-review'};
      const result=await post('/v1/invoice-mailbox/request',active,{...body,purpose:'customer-invoice',email:customerEmail,linkId:challengeId});
      if(!await stillCurrent()||!renewalAllowed()||result.data?.challengeId!==challengeId)return {state:'held-for-review'};
      return result.status===200&&result.data.state==='accepted'||result.status===202&&result.data.state==='uncertain'
       ?{state:'waiting',challengeId}:{state:'held-for-review'};
     }
     if(invoiceConsent&&selfService(record)&&operation!=='inspect'){
      if(!await stillCurrent()||!renewalAllowed())return {state:'held-for-review'};
      const data={...body,purpose:'customer-invoice',...(operation==='request'?{email:customerEmail}:{challengeId,code})};
      const result=await post('/v1/invoice-mailbox/'+operation,active,data);
      if(!await stillCurrent()||!renewalAllowed())return {state:'held-for-review'};
      if(operation==='request'){
       if(((result.status===200&&result.data?.state==='accepted')||(result.status===202&&result.data?.state==='uncertain'))&&accountIdValid(result.data.challengeId))
        return {state:result.data.state,challengeId:result.data.challengeId};
       return {state:'held-for-review'};
      }
      const confirmed=await inspect();
      return confirmed?.verified&&confirmed.challengeId===challengeId&&await stillCurrent()&&renewalAllowed()
       ?{state:'verified',challengeId}:result.status===409&&result.data?.state==='not-confirmed'?{state:'not-confirmed'}:{state:'held-for-review'};
     }
     const prior=await inspect();
     if(!prior||!await stillCurrent()||!renewalAllowed())return {state:'held-for-review'};
     if(operation==='inspect')return {state:'authorized',verified:prior.verified};
     if(operation==='confirm'&&prior.verified&&prior.challengeId===challengeId)return {state:'verified',challengeId};
     if(prior.verified)return {state:'held-for-review'};
     if(operation==='confirm'&&prior.challengeId!==challengeId)return {state:'held-for-review'};
     const response=await post('/v1/customer-verification/'+operation,active,operation==='confirm'?{...body,challengeId,code}:body);
     if(!await stillCurrent()||!renewalAllowed())return {state:'held-for-review'};
     if(operation==='request'){
      if((response.status===200&&response.data?.state==='accepted'||response.status===202&&response.data?.state==='uncertain')&&accountIdValid(response.data.challengeId))return {state:response.data.state,challengeId:response.data.challengeId};
      return {state:'held-for-review'};
     }
     const confirmed=await inspect();
     return confirmed?.verified&&confirmed.challengeId===challengeId&&await stillCurrent()?{state:'verified',challengeId}:response.status===409&&response.data?.state==='not-confirmed'?{state:'not-confirmed'}:{state:'held-for-review'};
    }catch{return {state:'held-for-review'};}
   });
  },
  // Idempotent withdrawal, independent of customer sending flags.
  async revokeCustomerConsent({credentialId,expectedEmail,expectedOwnerId,expectedInstallationId,consentKey,stillCurrent}){
   if(typeof consentKey!=='string'||!/^[a-f0-9]{64}$/.test(consentKey)||typeof stillCurrent!=='function')return {state:'held-for-review'};
   return exclusively(credentialId,async()=>{
    try{
     const record=await read('mailnext',credentialId);
     if(record.email!==expectedEmail||record.ownerId!==expectedOwnerId||record.installationId!==expectedInstallationId||!await stillCurrent())return {state:'held-for-review'};
     const active=await customerAccess(record);
     if(!active||!renewalAllowed()||!await stillCurrent())return {state:'held-for-review'};
     const r=await post('/v1/customer-consent/revoke',active,{consentKey});
     return {state:r.status===200&&r.data?.state==='revoked'?'revoked':'held-for-review'};
    }catch{return {state:'held-for-review'};}
   });
  },
  // Internal customer financial transport, no SMTP fallback or automatic renewal.
  async customerFinancial({credentialId,expectedEmail,expectedOwnerId,expectedInstallationId,customerEmail,kind,body,operation,stillCurrent}){
   if(!['customer-invoice','customer-payment-receipt','customer-registration','customer-quotation','customer-cheque-status','customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder','customer-monthly-statement','customer-settled-account','customer-invoice-cancellation','customer-partial-return','customer-fifo-receipt','customer-refund-payment'].includes(kind)||!['inspect','submit'].includes(operation)||typeof customerEmail!=='string'||!customerEmail||typeof stillCurrent!=='function'||!body?.binding)return {state:'held-for-review'};
   return exclusively(credentialId,async()=>{
    try{
     const record=await read('mailnext',credentialId);
     if(record.email!==expectedEmail||record.ownerId!==expectedOwnerId||record.installationId!==expectedInstallationId||!await stillCurrent())return {state:'held-for-review'};
     const active=await customerAccess(record);
     if(!active||!renewalAllowed()||!await stillCurrent())return {state:'held-for-review'};
     if(selfService(record)&&kind!=='customer-invoice')return {state:'held-for-review'};
     const binding={...body.binding,addressProof:createHash('sha256').update(JSON.stringify(['ARS customer address v1',customerEmail])).digest('hex')};
     const path='/v1/customer-notifications/'+kind;
     let pre=await post(path+'/status',active,binding);
     // Only the read-only permission probe can be repeated. A lost PDF response
     // must never cause another submission, including after a restart.
     if(kind==='customer-invoice'&&operation==='submit'&&pre.status===0&&renewalAllowed()&&await stillCurrent()){
      pre=await post(path+'/status',active,binding);
     }
     if(pre.status!==200||pre.data?.state!=='authorized'||!await stillCurrent()||!renewalAllowed())return {state:'held-for-review'};
     if(operation==='inspect')return {state:'authorized'};
     const result=await post(path,active,{...body,binding});
     return {state:result.status===200&&result.data?.state==='accepted'?'accepted':'uncertain'};
    }catch{return {state:'held-for-review'};}
   });
  },
  // Internal server-only recovery delivery. Never renew, enroll, or fall back
  // to another transport while handling an unauthenticated recovery request.
  async deliverRecovery({credentialId,expectedEmail,expectedOwnerId,expectedInstallationId,challengeId,code,stillCurrent}){
   if(!accountIdValid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code)||typeof expectedOwnerId!=='string'||!expectedOwnerId||typeof expectedInstallationId!=='string'||!expectedInstallationId||typeof stillCurrent!=='function')return {state:'not-submitted'};
   return exclusively(credentialId,async()=>{
    try{
     const record=await read('mailnext',credentialId);
     if(record.email!==expectedEmail||record.ownerId!==expectedOwnerId||record.installationId!==expectedInstallationId||!await stillCurrent())return {state:'not-submitted'};
     const active=await resolve(record,false);
     if(!active||!renewalAllowed()||!await stillCurrent())return {state:'not-submitted'};
     const result=await post('/v1/recovery/deliver',active,{challengeId,code});
     return {state:result.status===200&&result.data?.state==='accepted'?'accepted':'held-for-review'};
    }catch{return {state:'held-for-review'};}
   });
  },
  // Intended for a future immutable outbox adapter only. No retry or SMTP
  // fallback after a submission. Caller must retain its existing local intent.
  async submitNotification({credentialId,expectedEmail,expectedOwnerId,expectedInstallationId,kind,snapshot}){
   if(!kinds.has(kind))throw Error('Unsupported managed notification.');
   return exclusively(credentialId,async()=>{
    const record=await read('mailnext',credentialId);
    if(record.email!==expectedEmail||(expectedOwnerId!==undefined&&record.ownerId!==expectedOwnerId)||(expectedInstallationId!==undefined&&record.installationId!==expectedInstallationId))return {state:'not-submitted'};
    const active=await resolve(record,false);
    if(!active||!renewalAllowed())return {state:'not-submitted'};
    const r=await post('/v1/notifications/'+kind,active,snapshot);
    return {state:r.status===200&&r.data?.state==='accepted'?'accepted':'held-for-review'};
   });
  }
 });
}
