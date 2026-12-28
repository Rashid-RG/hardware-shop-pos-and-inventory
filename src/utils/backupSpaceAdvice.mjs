// Never change the server's decision or promise space for an unknown dump.
const gib=1024**3;
const size=x=>Number.isSafeInteger(x)&&x>=0;
const roundUp=n=>Math.ceil(n*10/gib)/10;
export function backupSpaceAdvice(storage){
 const {totalBytes:t,availableBytes:a,detail}=storage??{};
 const c=detail?.capacity;
 if(!size(t)||!t||!size(a)||a>t||!size(c?.requiredBytes)||!c.requiredBytes||
    c.allowed!==(a>=c.requiredBytes))
  return 'Backup space could not be confirmed. Check the drive and refresh. Keep all backup files.';
 const threshold=Math.max(gib,Math.ceil(t/10));
 const extra=Math.max(0,threshold-a);
 const free=Math.floor(1000*a/t)/10+'% free on the local drive.';
 if(!c.allowed)return free+' Automatic cloud backup needs about '+roundUp(c.requiredBytes)+' GiB locally. Free at least '+roundUp(c.requiredBytes-a)+' GiB before retrying.';
 if(extra>0)return free+' The next backup fits the current estimate. Free about '+roundUp(extra)+' GiB to clear the local space warning.';
 return free+' The next backup fits the current estimate.';
}
