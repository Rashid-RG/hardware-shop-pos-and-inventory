// Local, non-archive notification evidence. Do not recreate a missing
// enrollment automatically from restored database records.
import {createHash,randomUUID} from 'node:crypto';
import {open,lstat,realpath,mkdir,readFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const identity=x=>x?.database==='hardware_pos_ars'&&typeof x.system_identifier==='string'&&/^\d+$/.test(x.system_identifier)&&typeof x.database_oid==='string'&&/^\d+$/.test(x.database_oid);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function folder(root,create=false){
 const canonical=await realpath(root),dir=join(canonical,'business-email-delivery-evidence');
 if(create)await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const stat=await lstat(dir);
 if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await realpath(dir),dir))throw Error('Invalid notification evidence storage.');
 return dir;
}
async function writeExclusive(p,value){
 const file=await open(p,'wx',0o600);
 try{await file.writeFile(JSON.stringify(value));await file.sync();}finally{await file.close();}
}
export async function createEmailDeliveryBinding(root,revision,dbIdentity,transport='smtp'){
 if(!['smtp','managed'].includes(transport)||!uuid(revision)||!identity(dbIdentity))throw Error('Invalid notification enrollment identity.');
 const dir=await folder(root,true);
 await writeExclusive(join(dir,'binding.json'),{schema:1,revision,database:dbIdentity,...(transport==='managed'?{transport}: {})});
}
// Caller must hold the owner enrollment transaction lock, verify a new OTP
// and quarantine old jobs before replacing this binding. Old intent files
// remain intact. A failed database commit leaves delivery paused.
export async function replaceEmailDeliveryBinding(root,revision,dbIdentity){
 if(!uuid(revision)||!identity(dbIdentity))throw Error('Invalid notification enrollment identity.');
 const dir=await folder(root,true),target=join(dir,'binding.json'),temporary=join(dir,'binding-'+randomUUID()+'.tmp');
 try{
  await writeExclusive(temporary,{schema:1,revision,database:dbIdentity});
  try{const info=await lstat(target);if(!info.isFile()||info.isSymbolicLink()||info.size>8192||!samePath(await realpath(target),target))throw Error('Invalid existing notification evidence.');const previous=JSON.parse(await readFile(target,'utf8'));if(previous.transport!==undefined&&previous.transport!=='smtp')throw Error('Managed delivery cannot be replaced through SMTP reactivation.');}catch(e){if(e.code!=='ENOENT')throw e;}
  await rename(temporary,target);
 }finally{await unlink(temporary).catch(()=>{});}
}
export async function openEmailDeliveryGuard(root,revision,dbIdentity,transport='smtp'){
 if(!['smtp','managed'].includes(transport)||!uuid(revision)||!identity(dbIdentity))return null;
 try{
  const dir=await folder(root),p=join(dir,'binding.json'),stat=await lstat(p);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>8192||!samePath(await realpath(p),p))return null;
  const r=JSON.parse(await readFile(p,'utf8'));
  if(r.schema!==1||(r.transport??'smtp')!==transport||r.revision!==revision||!identity(r.database)||r.database.system_identifier!==dbIdentity.system_identifier||r.database.database_oid!==dbIdentity.database_oid)return null;
  return {async reserve(job){
   if(job?.owner_revision!==revision||typeof job.id!=='string'||!job.id||job.id.length>512)throw Error('Notification binding changed.');
   // One durable intent per job; no recipient address or business payload.
   // A crash before submission can cause a false positive, intentionally.
   const key=createHash('sha256').update(JSON.stringify([revision,job.id])).digest('hex');
   try{await writeExclusive(join(dir,key+'.intent'),{schema:1,key,createdAt:new Date().toISOString()});return true;}
   catch(e){if(e.code==='EEXIST')return false;throw e;}
  }};
 }catch{return null;}
}
