// Server-side Windows client foundation. No browser or renderer access to
// credentials. No production activation or outbox scheduling in this module.
import {randomBytes} from 'node:crypto';
import {accountIdValid,validateAccountCredential} from './windows-account-credentials.mjs';
import {resolveManagedCredential} from './managed-mail-renewal-client.mjs';

const kinds=new Set(['registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary']);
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
   const response=await fetcher(origin+route,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+record.token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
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
  const r=await post('/v1/installation/status',record,{});
  const d=r.data;
  const authorized=r.status===200&&d?.state==='authorized'&&d.scope===scope&&d.ownerId===record.ownerId&&d.installationId===record.installationId&&d.email===record.email&&Number.isSafeInteger(d.revision)&&d.revision>0;
  return {authorized,httpStatus:r.status===401&&d?.state!=='unauthorized'?0:r.status,revision:authorized?d.revision:null,expiresAt:authorized?d.expiresAt:null};
 }
 async function status(record,scope){return (await probe(record,scope)).authorized;}
 async function resolve(root,renew){
  return resolveManagedCredential({root,store,read,probe:record=>probe(record,'notifications'),rotate:(old,next)=>post('/v1/installation/renew',old,{nextToken:next.token}),renew,allowed:renewalAllowed});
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
  async requestVerification(recordId){
   return exclusively(recordId,async()=>{
    const record=await read('mailbootstrap',recordId);
    if(!await status(record,'verification'))return {state:'unavailable'};
    const r=await post('/v1/verification/request',record,{});
    if((r.status===200&&r.data?.state==='accepted'||r.status===202&&r.data?.state==='uncertain')&&accountIdValid(r.data.challengeId))return {state:r.data.state,challengeId:r.data.challengeId};
    return {state:'held-for-review'};
   });
  },
  async confirmVerification({recordId,challengeId,code}){
   if(!accountIdValid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Invalid verification input.');
   return exclusively(recordId,async()=>{
    const bootstrap=await read('mailbootstrap',recordId),name='mailnext-'+challengeId;
    let next;
    try{next=await read('mailnext',challengeId);}catch{
     // CreateNew storage refuses replacement or damaged existing records.
     // A response must never be sent before the new token is durably retained.
     next={schema:1,kind:'mailnext',id:challengeId,origin,ownerId:bootstrap.ownerId,email:bootstrap.email,installationId:bootstrap.installationId,token:randomBytes(32).toString('base64url'),challengeId};
     await store.write(name,next);
     next=await read('mailnext',challengeId);
    }
    if(!bound(bootstrap,next)||next.challengeId!==challengeId||next.token===bootstrap.token)throw Error('Protected mail identity differs.');
    if(await status(next,'notifications'))return {state:'verified',credentialId:challengeId};
    if(!await status(bootstrap,'verification'))return {state:'held-for-review'};
    const r=await post('/v1/verification/confirm',bootstrap,{challengeId,code,nextToken:next.token});
    // Never trust a confirmation response alone. Reconcile using the
    // replacement credential, even if the response was lost.
    if(await status(next,'notifications'))return {state:'verified',credentialId:challengeId};
    return {state:r.status===409&&r.data?.state==='not-confirmed'?'not-confirmed':'held-for-review'};
   });
  },
  async inspectCredential(credentialId,expectedEmail){
   const record=await read('mailnext',credentialId);
   if(record.email!==expectedEmail||!await resolve(record,renewalEnabled))return {state:'unavailable'};
   return {state:'authorized',ownerId:record.ownerId,installationId:record.installationId};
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
