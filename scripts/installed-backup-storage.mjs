// Read-only inventory and conservative capacity planning. No deletion,
 // relocation, remote mutation or restore authorization is performed here.
import {lstat,readdir,readFile,statfs} from 'node:fs/promises';
import {join} from 'node:path';
import {managedArchiveCaptureTime} from './installed-cloud-backup-policy.mjs';
import {recoveryMembers} from './cloud-recovery-download.mjs';
const GiB=1024**3;
const safeSize=n=>Number.isSafeInteger(n)&&n>=0;
const validDate=s=>typeof s==='string'&&Number.isFinite(Date.parse(s));
export function backupCapacity({availableBytes,totalBytes,largestSetBytes}){
 if(!safeSize(availableBytes)||!safeSize(totalBytes)||totalBytes===0||availableBytes>totalBytes||!safeSize(largestSetBytes))return {allowed:false,reason:'capacity-unknown',requiredBytes:null};
 // Reserve room for the OS, the new local archive and temporary work. This
 // is a conservative estimate, not a guarantee of future dump size.
 const requiredBytes=Math.max(2*GiB,Math.ceil(totalBytes*0.05))+Math.max(256*1024**2,largestSetBytes*2);
 if(!safeSize(requiredBytes))return {allowed:false,reason:'capacity-unknown',requiredBytes:null};
 return {allowed:availableBytes>=requiredBytes,reason:availableBytes>=requiredBytes?'ready':'low-storage',requiredBytes};
}
export function previewRetention(sets,now=Date.now()){
 // Only dated, complete sets with historical cloud verification participate.
 // Unknown, incomplete and nonverified sets are never candidates.
 const eligible=sets.filter(x=>safeSize(x.bytes)&&x.complete===true&&x.cloudRecorded===true&&Number.isFinite(x.capturedAt)&&x.capturedAt<=now).sort((a,b)=>b.capturedAt-a.capturedAt||a.name.localeCompare(b.name));
 const keep=new Set(eligible.slice(0,7).map(x=>x.name)),daily=new Set(),weekly=new Set(),monthly=new Set();
 const dayMs=86400000;
 for(const x of eligible){
  const age=now-x.capturedAt,d=new Date(x.capturedAt);
  const day=d.toISOString().slice(0,10),week=Math.floor(x.capturedAt/(7*dayMs)),month=day.slice(0,7);
  if(age<=30*dayMs&&!daily.has(day)){daily.add(day);keep.add(x.name);}
  if(age<=84*dayMs&&!weekly.has(week)){weekly.add(week);keep.add(x.name);}
  if(age<=366*dayMs&&!monthly.has(month)){monthly.add(month);keep.add(x.name);}
 }
 const candidates=eligible.filter(x=>!keep.has(x.name));
 return {reviewCount:candidates.length,reviewBytes:candidates.reduce((sum,x)=>sum+x.bytes,0),protectedCount:sets.length-candidates.length};
}
async function regular(p,max=Number.MAX_SAFE_INTEGER){
 const s=await lstat(p);
 if(!s.isFile()||s.isSymbolicLink()||!safeSize(s.size)||s.size<1||s.size>max)throw Error('Invalid backup member.');
 return s;
}
export async function inspectInstalledBackupStorage(root,now=Date.now()){
 const rootInfo=await lstat(root);
 if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw Error('Invalid backup storage.');
 const entries=await readdir(root);
 const history=join(root,'drive-history'),verified=new Set();
 try{
  const stat=await lstat(history);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Invalid backup history.');
  for(const name of (await readdir(history)).filter(x=>/^[a-f0-9-]{36}\.json$/.test(x))){
   try{
    const p=join(history,name);await regular(p,65536);
    const row=JSON.parse(await readFile(p,'utf8'));
    if(row.phase==='verified'&&row.attemptId+'.json'===name&&validDate(row.verifiedAt)&&Date.parse(row.verifiedAt)<=now&&typeof row.archive==='string')verified.add(row.archive);
   }catch{/* malformed evidence is never used to identify a review candidate */}
  }
 }catch(error){if(error.code!=='ENOENT')throw error;}
 const sets=[];
 for(const name of entries.filter(x=>/^ars-[a-z0-9_-]+-(with-uploads|database-only)\.dump$/i.test(x))){
  let bytes=0,complete=true;
  try{
   for(const file of recoveryMembers(name.slice(0,-5))){
    try{bytes+=(await regular(join(root,file))).size;}catch{complete=false;}
   }
  }catch{complete=false;}
  if(!safeSize(bytes))throw Error('Backup inventory size overflow.');
  sets.push({name,bytes,complete,capturedAt:managedArchiveCaptureTime(name),cloudRecorded:verified.has(name)});
 }
 const disk=await statfs(root),availableBytes=disk.bavail*disk.bsize,totalBytes=disk.blocks*disk.bsize;
 const largestSetBytes=sets.reduce((n,x)=>Math.max(n,x.bytes),0);
 const totalSetBytes=sets.reduce((n,x)=>n+x.bytes,0);
 if(!safeSize(totalSetBytes))throw Error('Backup inventory size overflow.');
 const held=entries.some(x=>['.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock'].includes(x.toLowerCase()));
 return {availableBytes,totalBytes,largestSetBytes,totalSetBytes,archiveCount:sets.length,incompleteCount:sets.filter(x=>!x.complete).length,capacity:backupCapacity({availableBytes,totalBytes,largestSetBytes}),retention:held?{reviewCount:0,reviewBytes:0,protectedCount:sets.length,held:true}:{...previewRetention(sets,now),held:false}};
}
