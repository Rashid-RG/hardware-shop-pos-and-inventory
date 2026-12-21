// Fixed Google Drive quota probe. Never use account-wide quota figures to
// delete existing backups or infer that any particular remote file is safe.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolveBackupRcloneArgs} from './backup-rclone.mjs';
import {withDriveBackupLock} from './drive-backup-lock.mjs';
const exec=promisify(execFile),MiB=1024**2;
const bytes=n=>Number.isSafeInteger(n)&&n>=0;
export function parseDriveQuota(output){
 if(typeof output!=='string'||output.length>65536)throw Error('Drive quota unavailable.');
 const q=JSON.parse(output);
 if(!q||Array.isArray(q)||!bytes(q.total)||q.total===0||!bytes(q.free)||q.free>q.total)throw Error('Drive quota unavailable.');
 return {totalBytes:q.total,freeBytes:q.free};
}
export function cloudBackupCapacity(quota,setBytes){
 if(!quota||!bytes(quota.totalBytes)||quota.totalBytes===0||!bytes(quota.freeBytes)||quota.freeBytes>quota.totalBytes||!bytes(setBytes))return {allowed:false,reason:'quota-unknown',requiredBytes:null};
 // Estimate encryption overhead and leave a modest reserve for shared
 // Google storage. Provider quota can change after this check.
 const requiredBytes=Math.ceil(setBytes*1.05)+128*MiB;
 if(!bytes(requiredBytes))return {allowed:false,reason:'quota-unknown',requiredBytes:null};
 return {allowed:quota.freeBytes>=requiredBytes,reason:quota.freeBytes>=requiredBytes?'ready':'low-cloud-storage',requiredBytes};
}
export async function inspectInstalledCloudQuota(project,backupRoot,stillAllowed,stopping=()=>false){
 return withDriveBackupLock(backupRoot,async()=>{
  if(stopping())return null;
  if(!stillAllowed())throw Error('Backup operation unavailable.');
  const {exe,args}=await resolveBackupRcloneArgs(project);
  // A failed read-only "about" probe (offline, timeout, unknown quota)
  // refuses new work. Lock acquisition, cleanup and safety checks must
  // still succeed independently before this result can reach a caller.
  let quota=null;
  try{
   const {stdout}=await exec(exe,[...args,'about','ars-drive:','--json','--contimeout','10s','--timeout','15s','--retries','1','--low-level-retries','1'],{cwd:project,windowsHide:true,timeout:30000,maxBuffer:65536});
   quota=parseDriveQuota(stdout);
  }catch{/* no confirmed quota */}
  if(stopping())return null;
  if(!stillAllowed())throw Error('Backup operation unavailable.');
  return quota?{...quota,checkedAt:new Date().toISOString()}:null;
 });
}
