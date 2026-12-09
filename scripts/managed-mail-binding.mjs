// Internal selection evidence for the managed transport. Not an HTTP route,
// owner enrollment API or scheduler. Call retain only after explicit owner
// authorization and consent, inside the protected local enrollment workflow.
// Never use an email match alone to migrate an existing SMTP owner.
import {accountIdValid,validateAccountCredential} from './windows-account-credentials.mjs';
import {openEmailDeliveryGuard} from '../backend/services/businessEmailReplayGuard.mjs';

function localIdentity(owner,database){
 if(!accountIdValid(owner?.revision)||typeof owner.userId!=='string'||!owner.userId||owner.userId.length>512||typeof owner.email!=='string'||owner.enabled!==true||owner.verified!==true||owner.role!=='Super Admin'||database?.database!=='hardware_pos_ars'||typeof database.system_identifier!=='string'||typeof database.database_oid!=='string')throw Error('Verified local owner and database identity required.');
 const date=new Date(owner.userCreatedAt);
 if(!owner.userCreatedAt||!Number.isFinite(date.getTime()))throw Error('Invalid local owner identity.');
 return {id:owner.revision,userId:owner.userId,userCreatedAt:date.toISOString(),email:owner.email,database:database.database,systemIdentifier:database.system_identifier,databaseOid:database.database_oid};
}
const matches=(record,local,origin)=>record.origin===origin&&Object.keys(local).every(k=>record[k]===local[k]);
function adapterBinding(record){
 return Object.freeze({credentialId:record.credentialId,ownerRevision:record.id,ownerId:record.ownerId,installationId:record.installationId,email:record.email});
}
export function createManagedMailBindingStore({root,origin,store,client}){
 const url=new URL(origin);
 if(url.protocol!=='https:'||url.origin!==origin||typeof root!=='string'||!root||typeof store?.read!=='function'||typeof store?.write!=='function'||typeof client?.inspectCredential!=='function')throw Error('Protected managed mail binding store required.');
 async function guarded(local,database){
  const guard=await openEmailDeliveryGuard(root,local.id,database,'managed');
  if(!guard)throw Error('Existing local email delivery evidence is unavailable.');
  return guard;
 }
 async function inspect(record){
  const remote=await client.inspectCredential(record.credentialId,record.email);
  return remote?.state==='authorized'&&remote.ownerId===record.ownerId&&remote.installationId===record.installationId;
 }
 return Object.freeze({
  // The trusted enrollment coordinator must supply identities from a fresh
  // local owner authorization and independently provisioned relay account.
  // This operation never writes or replaces the local owner row or replay
  // evidence. A missing guard is not permission to recreate it.
  async retain({owner,database,credentialId,ownerId,installationId}){
   const local=localIdentity(owner,database);
   const name='mailbinding-'+local.id;
   const record=validateAccountCredential(name,{schema:1,kind:'mailbinding',origin,...local,credentialId,ownerId,installationId});
   await guarded(local,database);
   if(!await inspect(record))throw Error('Verified managed mail identity differs.');
   // Native store writes exclusively and permits only exact byte-equivalent
   // replay. A different selection requires separate protected migration.
   await store.write(name,record);
   const saved=validateAccountCredential(name,await store.read(name));
   if(Object.keys(record).some(k=>record[k]!==saved[k]))throw Error('Managed mail binding differs after publication.');
   return adapterBinding(saved);
  },
  async open({owner,database}){
   try{
    const local=localIdentity(owner,database),name='mailbinding-'+local.id;
    const record=validateAccountCredential(name,await store.read(name));
    if(!matches(record,local,origin))return null;
    const guard=await guarded(local,database);
    if(!await inspect(record))return null;
    return Object.freeze({binding:adapterBinding(record),guard});
   }catch{return null;}
  }
 });
}
