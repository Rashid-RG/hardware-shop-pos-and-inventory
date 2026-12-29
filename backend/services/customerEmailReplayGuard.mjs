// Customer-only delivery intent evidence, separate from the owner outbox.
// Explicit installation binding; never recreate missing evidence on restore.
// The caller must separately establish current consent outside restored state.
import {createHash} from 'node:crypto';
import {open,lstat,realpath,mkdir,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const identity=v=>v?.database==='hardware_pos_ars'&&typeof v.system_identifier==='string'&&/^\d+$/.test(v.system_identifier)&&typeof v.database_oid==='string'&&/^\d+$/.test(v.database_oid);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const kinds=new Set(['invoice','payment-receipt','fifo-receipt','cheque-status','invoice-cancellation','partial-return','upcoming-reminder','due-reminder','overdue-reminder','monthly-statement','registration','quotation','settled-account','refund-payment']);
const id=v=>typeof v==='string'&&v.length>0&&v.length<=200&&!/[\x00-\x1f\x7f]/.test(v);
async function directory(root,create=false){
 const canonical=await realpath(root),dir=join(canonical,'customer-email-delivery-evidence');
 if(create)await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const info=await lstat(dir);
 if(!info.isDirectory()||info.isSymbolicLink()||!samePath(await realpath(dir),dir))throw Error('Invalid customer email evidence directory.');
 return dir;
}
async function exclusive(path,value){
 const handle=await open(path,'wx',0o600);
 try{await handle.writeFile(JSON.stringify(value));await handle.sync();}finally{await handle.close();}
}
export async function createCustomerDeliveryBinding(root,installationRevision,database){
 if(!uuid(installationRevision)||!identity(database))throw Error('Invalid customer delivery binding.');
 const dir=await directory(root,true);
 await exclusive(join(dir,'binding.json'),{schema:1,installationRevision,database});
}
async function binding(root,installationRevision,database){
 if(!uuid(installationRevision)||!identity(database))return null;
 try{
  const dir=await directory(root),path=join(dir,'binding.json'),info=await lstat(path);
  if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>8192||!samePath(await realpath(path),path))return null;
  const record=JSON.parse(await readFile(path,'utf8'));
  if(record.schema!==1||record.installationRevision!==installationRevision||!identity(record.database)||record.database.system_identifier!==database.system_identifier||record.database.database_oid!==database.database_oid)return null;
  return dir;
 }catch{return null;}
}
// Consent evidence is independent of the database and owner revision.
// No raw email, name, address or consent document is retained here.
function consentKey({shopId,customerId,preferenceRevision}){
 if(!id(shopId)||!id(customerId)||customerId==='cust-walkin'||!uuid(preferenceRevision))throw Error('Invalid customer consent identity.');
 return createHash('sha256').update(JSON.stringify(['ars-customer-consent-v1',shopId,customerId,preferenceRevision])).digest('hex');
}
function consentProof(scope){
 if(typeof scope.recipient!=='string'||!scope.recipient||scope.recipient.length>254||/[\x00-\x1f\x7f]/.test(scope.recipient))throw Error('Invalid consent recipient.');
 if(typeof scope.incarnation!=='string'||!scope.incarnation.trim()||scope.incarnation.length>100||/[\x00-\x1f\x7f]/.test(scope.incarnation))throw Error('Invalid consent customer identity.');
 return createHash('sha256').update(JSON.stringify(['ars-customer-consent-address-v2',consentKey(scope),scope.recipient,scope.incarnation])).digest('hex');
}
async function exists(path){
 try{await lstat(path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}
}
async function approved(dir,scope,installationRevision){
 const key=consentKey(scope),revocation=join(dir,key+'.revoked'),path=join(dir,key+'.approved');
 if(await exists(revocation))return false;
 try{
  const info=await lstat(path);
  if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>4096||!samePath(await realpath(path),path))return false;
  const p=JSON.parse(await readFile(path,'utf8'));
  return p.schema===2&&p.key===key&&p.installationRevision===installationRevision&&p.proof===consentProof(scope)&&!await exists(revocation);
 }catch{return false;}
}
// Called BEFORE committing a consent replacement or address change, even if
// delivery flags are off. A failed database commit intentionally leaves the
// old approval revoked. Only explicit fresh consent may create a new revision.
export async function retainCustomerConsentRevocation(root,scope){
 const key=consentKey(scope),canonical=await realpath(root);
 // A never-provisioned directory contains no positive authorization. Do not
 // silently create or recreate a delivery binding here.
 if(!await exists(join(canonical,'customer-email-delivery-evidence')))return false;
 const dir=await directory(root);
 try{await exclusive(join(dir,key+'.revoked'),{schema:1,key,revokedAt:new Date().toISOString()});}
 catch(e){if(e.code!=='EEXIST')throw e;}
 return true;
}
// Explicit internal provisioning only, after fresh independent mailbox and
// consent review. Never call automatically from a restored database row.
export async function attestCustomerConsent(root,installationRevision,database,scope){
 const dir=await binding(root,installationRevision,database);
 if(!dir)throw Error('Customer consent evidence unavailable.');
 const key=consentKey(scope),proof=consentProof(scope);
 if(await exists(join(dir,key+'.revoked')))return false;
 try{await exclusive(join(dir,key+'.approved'),{schema:2,key,proof,installationRevision});}
 catch(e){if(e.code!=='EEXIST')throw e;}
 return approved(dir,scope,installationRevision);
}
// No recipient, amount or payload is stored in the intent. Deduplicate by
// stable event identity, not the mutable preference revision or address.
export function customerDeliveryIntentKey(job){
 if(!id(job?.shopId)||!id(job?.customerId)||job.customerId==='cust-walkin'||!id(job.sourceId)||!kinds.has(job.kind)||!uuid(job.preferenceRevision))throw Error('Invalid customer delivery identity.');
 const group=['upcoming-reminder','due-reminder','overdue-reminder'].includes(job.kind)?'daily-reminder':job.kind;
 const customerScoped=['daily-reminder','monthly-statement','registration'].includes(group);
 if(group==='daily-reminder'&&!/^\d{4}-\d{2}-\d{2}$/.test(job.sourceId))throw Error('Invalid reminder identity.');
 if(group==='monthly-statement'&&!/^\d{4}-\d{2}$/.test(job.sourceId))throw Error('Invalid monthly statement identity.');
 return createHash('sha256').update(JSON.stringify(['ars-customer-mail-v1',job.shopId,group,customerScoped?job.customerId:null,job.sourceId])).digest('hex');
}
export async function openCustomerDeliveryGuard(root,installationRevision,database){
 if(!await binding(root,installationRevision,database))return null;
 const challengePath=(dir,scope,challengeId)=>{
  if(!uuid(challengeId)||typeof scope.incarnation!=='string'||!scope.incarnation||scope.incarnation.length>100)throw Error('Invalid customer challenge.');
  return join(dir,createHash('sha256').update(JSON.stringify(['ars-managed-customer-challenge-v1',consentKey(scope),challengeId])).digest('hex')+'.challenge');
 };
 const checkChallenge=async(scope,challengeId,link=false)=>{
  try{
   const dir=await binding(root,installationRevision,database);
   if(!dir||await exists(join(dir,consentKey(scope)+'.revoked')))return false;
   const path=challengePath(dir,scope,challengeId),info=await lstat(path);
   if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>4096||!samePath(await realpath(path),path))return false;
   const p=JSON.parse(await readFile(path,'utf8'));
   const now=Date.now();
   return p.schema===1&&p.installationRevision===installationRevision&&p.proof===consentProof(scope)&&p.incarnation===scope.incarnation&&p.challengeId===challengeId&&Number.isSafeInteger(p.retainedAt)&&p.retainedAt<=now&&(link?p.invoiceLink===true&&now-p.retainedAt<7*86400000:!p.invoiceLink&&now-p.retainedAt<600000)&&!await exists(join(dir,consentKey(scope)+'.revoked'));
  }catch{return false;}
 };
 const ackPath=(dir,ownerId,key)=>{
  if(!id(ownerId)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid hosted revocation identity.');
  const ackKey=createHash('sha256').update(JSON.stringify(['ars-customer-revocation-ack-v1',ownerId,key])).digest('hex');
  return join(dir,ackKey+'.revocation-ack');
 };
 const hasAck=async(dir,ownerId,key)=>{
  const path=ackPath(dir,ownerId,key);
  try{const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>4096||!samePath(await realpath(path),path))return false;
   const p=JSON.parse(await readFile(path,'utf8'));return p.schema===1&&p.key===key&&p.ownerId===ownerId;
  }catch{return false;}
 };
 return {get installationRevision(){return installationRevision;},async pendingRevocations(ownerId,limit=10){
  if(!id(ownerId)||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('Invalid revocation batch.');
  const dir=await binding(root,installationRevision,database);if(!dir)throw Error('Customer delivery evidence unavailable.');
  const pending=[];
  for(const filename of (await readdir(dir)).sort()){
   if(!/^[a-f0-9]{64}\.revoked$/.test(filename))continue;
   const key=filename.slice(0,64);
   if(!await hasAck(dir,ownerId,key))pending.push(key);
   if(pending.length>=limit)break;
  }
  return pending;
 },async acknowledgeRevocation(ownerId,key){
  const dir=await binding(root,installationRevision,database);if(!dir)return false;
  const path=ackPath(dir,ownerId,key);
  if(!await exists(join(dir,key+'.revoked')))return false;
  try{await exclusive(path,{schema:1,key,ownerId});}catch(e){if(e.code!=='EEXIST')throw e;}
  return hasAck(dir,ownerId,key);
 },async retainChallenge(scope,challengeId,link=false){
  const dir=await binding(root,installationRevision,database);
  if(!dir||await exists(join(dir,consentKey(scope)+'.revoked')))return false;
  const path=challengePath(dir,scope,challengeId);
  try{await exclusive(path,{schema:1,installationRevision,proof:consentProof(scope),incarnation:scope.incarnation,challengeId,invoiceLink:link,retainedAt:Date.now()});}
  catch(e){if(e.code!=='EEXIST')throw e;}
  return checkChallenge(scope,challengeId,link);
 },authorizeChallenge:checkChallenge,async attestVerifiedChallenge(scope,challengeId,link=false){
  if(!await checkChallenge(scope,challengeId,link))return false;
  return attestCustomerConsent(root,installationRevision,database,scope);
 },async authorizeConsent(job){
  const dir=await binding(root,installationRevision,database);
  if(!dir)return false;
  try{return await approved(dir,job,installationRevision);}catch{return false;}
 },async reserve(job){
  const key=customerDeliveryIntentKey(job);
  const dir=await binding(root,installationRevision,database);
  if(!dir)throw Error('Customer delivery evidence is unavailable.');
  try{await exclusive(join(dir,key+'.intent'),{schema:1,key,createdAt:new Date().toISOString()});return true;}
  catch(e){if(e.code==='EEXIST')return false;throw e;}
 }};
}
