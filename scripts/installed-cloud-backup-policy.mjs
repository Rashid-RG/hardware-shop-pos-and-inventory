// Installed backup freshness is based on when the archive was started,
// not when a delayed transfer finally completed. The timestamp is a
// scheduling hint from a managed archive name, not a restore authorization.
export function managedArchiveCaptureTime(name){
 if(typeof name!=='string')return null;
 const windows=/^ars-hardware_pos_ars-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})-[a-f0-9]{32}-(?:v2-)?(?:with-uploads|database-only)\.dump$/i.exec(name);
 const mint=/^ars-mint-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-[a-f0-9]{32}-v2-(?:with-uploads|database-only)\.dump$/i.exec(name);
 const match=windows||mint;
 if(!match)return null;
 const [,y,m,d,h,min,sec]=match;
 const iso=y+'-'+m+'-'+d+'T'+h+':'+min+':'+sec+'.'+(windows?match[7]:'000')+'Z';
 const time=Date.parse(iso);
 return Number.isFinite(time)&&new Date(time).toISOString()===iso?time:null;
}
export function installedCloudBackupDecision(status,now=Date.now()){
 if(!Number.isFinite(now))return {run:false,reason:'invalid-clock'};
 if(status===null)return {run:true,reason:'first-backup'};
 if(!status||typeof status!=='object'||Array.isArray(status))return {run:false,reason:'review-required'};
 if(status.phase==='upload-failed'||status.phase==='local-failed')return {run:true,reason:'retry'};
 if(status.phase!=='verified')return {run:false,reason:'review-required'};
 const verified=typeof status.verifiedAt==='string'?Date.parse(status.verifiedAt):NaN;
 if(!Number.isFinite(verified)||verified>now)return {run:false,reason:'review-required'};
 const captured=managedArchiveCaptureTime(status.archive);
 // A legacy or unknown name may be a valid existing backup. Keep it, but
 // take a new managed copy rather than claiming its data is fresh.
 if(captured===null)return {run:true,reason:'capture-unknown'};
 if(captured>verified||captured>now)return {run:false,reason:'review-required'};
 return now-captured>=24*60*60*1000?{run:true,reason:'daily-due'}:{run:false,reason:'current'};
}

export function nextDailyCapture(status,now=Date.now()){
 const decision=installedCloudBackupDecision(status,now);
 if(!['current','daily-due'].includes(decision.reason))return null;
 const captured=managedArchiveCaptureTime(status.archive);
 return captured===null?null:new Date(captured+86400000).toISOString();
}
