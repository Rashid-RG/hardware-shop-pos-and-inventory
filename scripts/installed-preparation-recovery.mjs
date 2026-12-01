// Recovery before the first durable journal entry. Never reuse an incomplete
// dump or remove evidence. Only after native shutdown and gate acquisition.
import {lstat,realpath,readdir,mkdir,rename,open} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const partial=['final-backup','native-backup'];
const locks=['.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock'];
const forbidden=n=>/^(?:protected-|spawn-|pointer-|compatibility-|cold-restart\.json$|closed-)/.test(n);
async function plain(p){if(!(await lstat(p)).isDirectory()||!same(await realpath(p),p))throw Error('Invalid preparation recovery directory.');}
export async function inspectEmptyPreparation(loc,folder){
 await plain(folder);
 if((await readdir(join(folder,'journal'))).length)throw Error('Preparation journal is not empty.');
 const names=await readdir(folder);
 if(names.some(forbidden))throw Error('Later update evidence blocks preparation retry.');
 const maintenance=loc.platform==='win32'?['maintenance.json','maintenance-shutdown.json']:['maintenance-hold.json'];
 const control=await readdir(loc.control);
 if(!maintenance.every(n=>control.includes(n)))return false;
 for(const n of maintenance){const p=join(loc.control,n),st=await lstat(p);if(!st.isFile()||!same(await realpath(p),p)||st.size<1)throw Error('Invalid retained shutdown evidence.');}
 for(const n of partial)if(names.includes(n))await plain(join(folder,n));
 await plain(join(loc.runtime,'backups'));
 if((await readdir(join(loc.runtime,'backups'))).some(n=>locks.includes(n.toLowerCase())))return false;
 return true;
}
async function syncDir(p){if(process.platform!=='win32'){const d=await open(p,'r');try{await d.sync();}finally{await d.close();}}}
export async function retainInterruptedPreparation({loc,folder,scope,assertStopped,assertPrevious}){
 const check=async()=>{
  if(scope?.signal?.aborted||await scope?.assertActive()!==true||await assertStopped()!==true||await assertPrevious()!==true||!await inspectEmptyPreparation(loc,folder))throw Error('Stopped preparation recovery not verified.');
 };
 await check();
 const names=(await readdir(folder)).filter(n=>partial.includes(n));
 if(!names.length)return true;
 // Unique immutable archive folder; no overwrite, no delete. If the next
 // power loss occurs during these renames, the next retry keeps this folder.
 const history=join(folder,'interrupted-preparation-'+randomUUID());
 await mkdir(history,{mode:0o700});await syncDir(folder);
 for(const n of names){
  await check();await plain(join(folder,n));
  await rename(join(folder,n),join(history,n));await syncDir(history);await syncDir(folder);
 }
 await check();return true;
}
