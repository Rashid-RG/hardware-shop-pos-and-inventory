// Staging registration only. No local notification owner creation, welcome
// send, SMTP fallback or automatic activation. The trusted host supplies the
// pre-provisioned bootstrap record ID, service origin and live local identity.
import {accountIdValid,validateAccountCredential} from './windows-account-credentials.mjs';
const same=(a,b)=>Object.keys(a).every(k=>a[k]===b[k])&&Object.keys(a).length===Object.keys(b).length;
export function createManagedRegistration({origin,bootstrapId,store,client,stillCurrent}){
 if(new URL(origin).origin!==origin||!origin.startsWith('https://')||!accountIdValid(bootstrapId)||typeof stillCurrent!=='function'||typeof store?.read!=='function'||typeof store?.write!=='function'||typeof store?.listMailNext!=='function'||typeof client?.requestVerification!=='function'||typeof client?.confirmVerification!=='function'||typeof client?.inspectCredential!=='function')throw Error('Protected staging registration required.');
 const stageName='mailstage-'+bootstrapId;
 async function expectedStage(owner,database){
  if(owner?.role!=='Super Admin'||!owner.userId||!owner.userCreatedAt)throw Error('Local administrator required.');
  const b=validateAccountCredential('mailbootstrap-'+bootstrapId,await store.read('mailbootstrap-'+bootstrapId));
  if(b.origin!==origin||b.email!==owner.email)throw Error('Registered business email differs.');
  return validateAccountCredential(stageName,{schema:1,kind:'mailstage',id:bootstrapId,origin,ownerId:b.ownerId,installationId:b.installationId,email:b.email,userId:owner.userId,userCreatedAt:new Date(owner.userCreatedAt).toISOString(),database:database.database,systemIdentifier:database.system_identifier,databaseOid:database.database_oid});
 }
 async function check(){
  if(!await stillCurrent())throw Error('Local authorization changed.');
 }
 async function requireStage(expected){
  const retained=validateAccountCredential(stageName,await store.read(stageName));
  if(!same(expected,retained))throw Error('Protected enrollment identity differs.');
 }
 async function reconcile(expected,internal=false){
  // Discovery is explicit, bounded by the native inventory, and never sends.
  const candidates=(await store.listMailNext()).filter(r=>r.origin===origin&&r.ownerId===expected.ownerId&&r.installationId===expected.installationId&&r.email===expected.email);
  if(candidates.length>8)throw Error('Multiple enrollment records require review.');
  const active=[];
  for(const r of candidates){
   await check();
   const next=validateAccountCredential('mailnext-'+r.id,r);
   const status=await client.inspectCredential(next.id,expected.email);
   if(status?.state==='authorized'&&status.ownerId===expected.ownerId&&status.installationId===expected.installationId)active.push(next.id);
  }
  await check();
  return active.length===1?{state:'verified-staging',...(internal?{credentialId:active[0],ownerId:expected.ownerId,installationId:expected.installationId}: {})}:active.length>1?{state:'held-for-review'}:{state:'not-confirmed'};
 }
 return Object.freeze({
  async request({owner,database,consent,signup=false}){
   if(signup){
    if(consent!==true||owner?.role!=='Super Admin')throw Error('Explicit signup consent required.');
    await check();
    const stage=validateAccountCredential(stageName,{schema:1,kind:'mailstage',id:bootstrapId,
     origin,ownerId:'self_'+bootstrapId,installationId:bootstrapId,email:owner.email,userId:owner.userId,
     userCreatedAt:new Date(owner.userCreatedAt).toISOString(),database:database.database,
     systemIdentifier:database.system_identifier,databaseOid:database.database_oid});
    await store.write(stageName,stage);
    await requireStage(stage);
    await check();
    await client.prepareSignup(bootstrapId,owner.email);
   }
   if(consent!==true)throw Error('Explicit consent required.');
   await check();
   const expected=await expectedStage(owner,database);
   // Native CreateNew plus exact-replay check prevents owner replacement.
   await store.write(stageName,expected);
   await requireStage(expected);
   await check();
   const prior=await reconcile(expected);
   if(prior.state!=='not-confirmed')return prior;
   const result=await client.requestVerification(bootstrapId);
   await check();
   return result?.challengeId&&accountIdValid(result.challengeId)&&['accepted','uncertain'].includes(result.state)?{state:result.state,challengeId:result.challengeId}:{state:'held-for-review'};
  },
  async confirm({owner,database,challengeId,code}){
   await check();
   const expected=await expectedStage(owner,database);
   await requireStage(expected);
   if(!accountIdValid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Invalid verification input.');
   await check();
   const result=await client.confirmVerification({recordId:bootstrapId,challengeId,code});
   await check();
   if(result?.state==='verified')return reconcile(expected);
   return {state:result?.state==='not-confirmed'?'not-confirmed':'held-for-review'};
  },
  // Server-only activation proof; never expose this result through a route.
  async activationProof({owner,database}){
   await check();
   const expected=await expectedStage(owner,database);
   await requireStage(expected);
   return reconcile(expected,true);
  },
  async inspect({owner,database}){
   await check();
   const expected=await expectedStage(owner,database);
   await requireStage(expected);
   return reconcile(expected);
  }
 });
}
