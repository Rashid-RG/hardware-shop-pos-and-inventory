// Customer-only delivery intent evidence, separate from the owner outbox.
// Explicit installation binding; never recreate missing evidence on restore.
// The caller must separately establish current consent outside restored state.
import {createHash} from 'node:crypto';
import {open,lstat,realpath,mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const identity=v=>v?.database==='hardware_pos_ars'&&typeof v.system_identifier==='string'&&/^\d+$/.test(v.system_identifier)&&typeof v.database_oid==='string'&&/^\d+$/.test(v.database_oid);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const kinds=new Set(['invoice','payment-receipt','fifo-receipt','cheque-status','invoice-cancellation','partial-return','upcoming-reminder','due-reminder','overdue-reminder','monthly-statement','registration','quotation','settled-account']);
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
 return {async reserve(job){
  const key=customerDeliveryIntentKey(job);
  const dir=await binding(root,installationRevision,database);
  if(!dir)throw Error('Customer delivery evidence is unavailable.');
  try{await exclusive(join(dir,key+'.intent'),{schema:1,key,createdAt:new Date().toISOString()});return true;}
  catch(e){if(e.code==='EEXIST')return false;throw e;}
 }};
}
