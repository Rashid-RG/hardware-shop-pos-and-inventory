// Enrollment is an explicit offline-host operation. Checkout and startup only
// open existing evidence. Losing it requires review, never automatic repair.
import {lstat,mkdir,open,readFile,realpath,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createEmailDeliveryBinding,openEmailDeliveryGuard} from './businessEmailReplayGuard.mjs';
import {createManagedRegistration} from '../../scripts/managed-registration.mjs';
import {createCustomerDeliveryBinding,openCustomerDeliveryGuard,retainCustomerConsentRevocation} from './customerEmailReplayGuard.mjs';

async function directory(root,create=false){
 const dir=join(await realpath(root),'production-invoice-evidence');
 if(create)await mkdir(dir,{mode:0o700});
 const stat=await lstat(dir);
 if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(dir)!==dir)throw Error('Invalid invoice evidence directory.');
 return dir;
}
function identity({profile,owner,database}){
 if(!profile?.allowed()||owner?.verified!==true||owner.enabled!==true||owner.role!=='Super Admin'||
    owner.revision!==profile.scope.originalOwnerRevision)throw Error('Current verified owner required.');
 // Keep the original managed enrollment format. SMTP owners need their own
 // registration and cannot open evidence from a managed installation.
 return JSON.stringify([profile.scope.ownerTransport==='smtp'?2:1,profile.origin,profile.scope.setupId,owner.revision,profile.scope.activatedAt,
  database.database,database.system_identifier,database.database_oid]);
}
async function reviewed(options){
 const {profile,owner,database,store,client,stillCurrent}=options;
 const current=async()=>profile.allowed()&&await stillCurrent()===true&&profile.allowed();
 const registration=createManagedRegistration({origin:profile.origin,bootstrapId:profile.scope.setupId,store,client,stillCurrent:current});
 const proof=await registration.activationProof({owner,database});
 const binding={credentialId:proof.credentialId,ownerId:proof.ownerId,installationId:proof.installationId,
  ownerRevision:owner.revision,email:owner.email};
 if(proof.state!=='verified-staging'||binding.credentialId!==profile.scope.setupId||
    binding.installationId!==profile.scope.setupId||binding.ownerId!=='self_'+profile.scope.setupId||
    !await current()||(await client.invoiceReview(binding)).state!=='approved'||!await current())
  throw Error('Independent invoice device approval required.');
 return binding;
}
export async function enrollProductionInvoices(options){
 const {root,profile,database,confirmation,stillCurrent}=options;
 const record=identity(options);
 if(confirmation!=='ENROLL INVOICES '+profile.scope.setupId)throw Error('Confirm the reviewed invoice installation.');
 await reviewed(options);
 const dir=await directory(root,true);
 await createCustomerDeliveryBinding(dir,profile.scope.setupId,database);
 if(await stillCurrent()!==true||identity(options)!==record)throw Error('Enrollment identity changed.');
 const file=await open(join(dir,'enrollment.json'),'wx',0o600);
 try{await file.writeFile(record);await file.sync();}finally{await file.close();}
 return openProductionInvoices(options);
}
export async function openProductionInvoices(options){
 try{
  const {root,profile,database}=options,record=identity(options);
  const dir=await directory(root),path=join(dir,'enrollment.json'),stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>2048||await readFile(path,'utf8')!==record)return null;
  const guard=await openCustomerDeliveryGuard(dir,profile.scope.setupId,database);
  if(!guard)return null;
  // Explicit setup and verification always inspect the protected registration.
  // Background ticks can skip remote approval checks on an idle installation.
  if(options.workDue){
   const pending=await guard.pendingRevocations('self_'+profile.scope.setupId,1);
   if(!pending.length&&!await options.workDue())return null;
   if(!await options.stillCurrent()||identity(options)!==record)return null;
  }
  const binding=await reviewed(options);
  return profile.matches(binding,guard)&&identity(options)===record?{binding,guard}:null;
 }catch{return null;}
}
// Keep withdrawals independent of the network and of the current sending flag.
export async function retainProductionWithdrawal(root,scope){
 let dir;
 try{dir=await directory(root);}catch(error){if(error.code==='ENOENT')return false;throw error;}
 return retainCustomerConsentRevocation(dir,scope);
}

// Called only after local password verification. Return a small public result,
// never the registration proof, delivery guard, credentials or provider output.
export async function invoiceSetupStep(options,input){
 const {profile,owner,database,store,client,stillCurrent}=options;
 const record=identity(options),id=profile.scope.setupId;
 const current=async()=>await stillCurrent()===true&&identity(options)===record;
 if(input?.setupId!==id||!await current())throw Error('Setup changed.');
 const {action}=input;
 // Pausing is local, even if either remote service is offline. The previous
 // consent and every send intent are retained. Resume needs fresh consent.
 if(action==='pause-notifications'){
  if(!profile.notificationId||input.confirmation!=='PAUSE OWNER NOTIFICATIONS')throw Error('Confirm pause.');
  const dir=await directory(options.root);
  try{await rename(join(dir,'notification-consent.json'),join(dir,'notification-paused.json'));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  return {state:'paused'};
 }
 if(action==='status'||action==='notifications'){
  if(action==='notifications'&&(input.consent!==true||input.confirmation!=='ENABLE NEW OWNER NOTIFICATIONS'||
    !profile.notificationId))throw Error('Separate owner notification consent required.');
  const live=await openProductionInvoices(options);
  if(!live)return {state:'unconfirmed'};
  if(!profile.notificationId)return {state:'active'};
  const previous=await notificationConsent(options);
  if(!previous&&action==='notifications'){
   if(!await client.ownerChannel(live.binding,profile.notificationId,true)||!await current())throw Error('Notification approval required.');
   const dir=await directory(options.root);
   if(!await notificationConsent(options,true))await createEmailDeliveryBinding(dir,owner.revision,database,'managed');
   if(!await current())throw Error('Owner changed.');
   const since=await options.clock();
   if(!Number.isSafeInteger(since)||since<profile.scope.activatedAt)throw Error('Check the database clock.');
   const file=await open(join(dir,'notification-consent.json'),'wx',0o600);
   try{await file.writeFile(JSON.stringify([1,record,profile.notificationId,owner.email,since]));await file.sync();}
   finally{await file.close();}
  }
  const consent=previous||await notificationConsent(options);
  return {state:'active',notifications:!!consent&&!!await client.ownerChannel(live.binding,profile.notificationId)&&await current()};
 }
 if(input.consent!==true)throw Error('Explicit owner consent required.');
 if(action==='enable'){
  if(input.confirmation!=='ENROLL INVOICES '+id)throw Error('Confirm the selected setup.');
  // A lost acknowledgement may cause a transport replay. Only a complete
  // installation that passes all current owner and device checks can resume.
  // The exclusive creation path still refuses partial or mismatched records.
  if(await openProductionInvoices(options))return {state:'active'};
  const result=await enrollProductionInvoices({...options,confirmation:input.confirmation});
  return {state:result?'active':'unconfirmed'};
 }
 const registration=createManagedRegistration({origin:profile.origin,bootstrapId:id,store,client,stillCurrent:current});
 if(action==='request'||action==='confirm'){
  const result=action==='request'
   ?await registration.request({owner,database,consent:true,signup:true})
   :await registration.confirm({owner,database,challengeId:input.challengeId,code:input.code});
  if(!await current())throw Error('Owner changed.');
  if(result.state==='verified-staging')return {state:'verified'};
  if(action==='request'&&result.challengeId)return {state:'code',challengeId:result.challengeId};
  return {state:'unconfirmed'};
 }
 if(action==='review'||action==='check'){
  const proof=await registration.activationProof({owner,database});
  if(proof.state!=='verified-staging'||proof.credentialId!==id||proof.ownerId!=='self_'+id||
     proof.installationId!==id||!await current())throw Error('Owner verification required.');
  const result=await client.invoiceReview({...proof,email:owner.email},action==='review');
  if(!await current())throw Error('Owner changed.');
  if(result.state==='approved')return {state:'approved'};
  return {state:result.state==='pending'?'pending':'unconfirmed'};
 }
 throw Error('Unknown setup action.');
}

export async function notificationConsent(options,paused=false){
 try{
  const {owner,profile,database,root}=options;
  if(!profile.notificationId||profile.scope.ownerTransport!=='managed')return null;
  const dir=await directory(root),path=join(dir,paused?'notification-paused.json':'notification-consent.json'),stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)return null;
  const contents=await readFile(path,'utf8'),since=JSON.parse(contents)[4];
  if(!Number.isSafeInteger(since)||since<profile.scope.activatedAt||
    contents!==JSON.stringify([1,identity(options),profile.notificationId,owner.email,since]))return null;
  const guard=await openEmailDeliveryGuard(dir,owner.revision,database,'managed');
  return guard?{guard,scope:{since,revision:owner.revision,email:owner.email}}:null;
 }catch{return null;}
}
