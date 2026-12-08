import {lstat,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {installedCloudBackupDecision,managedArchiveCaptureTime} from './installed-cloud-backup-policy.mjs';
export const frequentIntervalMs=15*60*1000;
export const frequentAttemptLimit=4;
// Additional full archives are deliberately bounded. Daily recovery and
// immutable retry paths remain separate and are never suppressed by this cap.
export function frequentBackupDecision({enabled,status,change,attemptCount,now=Date.now()}){
 if(!enabled||!Number.isFinite(now))return false;
 const ordinary=installedCloudBackupDecision(status,now);
 if(ordinary.run||ordinary.reason!=='current'||change!=='tracked-change')return false;
 const captured=managedArchiveCaptureTime(status.archive);
 return captured!==null&&now-captured>=frequentIntervalMs&&Number.isSafeInteger(attemptCount)&&attemptCount>=0&&attemptCount<frequentAttemptLimit;
}
// Count all recent cloud attempts, not only successes, across restarts.
// Unknown or malformed evidence disables optional uploads, never daily ones.
export async function recentCloudAttemptCount(root,now=Date.now()){
 try{
  const history=join(root,'drive-history'),stat=await lstat(history);
  if(!stat.isDirectory()||stat.isSymbolicLink()||!Number.isFinite(now))return null;
  let count=0;
  for(const name of await readdir(history)){
   if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
   const p=join(history,name),s=await lstat(p);
   if(!s.isFile()||s.isSymbolicLink()||s.size>65536)return null;
   const record=JSON.parse(await readFile(p,'utf8')),time=typeof record.attemptedAt==='string'?Date.parse(record.attemptedAt):NaN;
   if(record.attemptId+'.json'!==name||!Number.isFinite(time)||time>now)return null;
   if(now-time<86400000)count++;
   if(count>=frequentAttemptLimit)return count;
  }
  return count;
 }catch{return null;}
}
