export function driveLabel(state){
 if(!state?.checked||state.installed!==true)return 'Drive status unavailable — refresh to check';
 if(state.ready===true&&state.configured===true){
  if(state.recoveryOnly===true)return 'Already connected · recovery only';
  if(state.recoveryOnly===false)return 'Already connected · saved on this computer';
 }
 return state.setupAllowed===true?'Not connected':'Drive settings need review';
}
export function dailyLabel(state,status,now=Date.now()){
 if(state?.recoveryOnly||!state?.ready)return 'Uploads unavailable';
 if(state.schedulePolicy==='legacy-fixed')return 'Scheduled runs use 8 PM Sri Lanka time';
 if(state.scheduled===false)return 'Daily backup is off';
 if(state.scheduled!==true||!status)return 'Schedule status unavailable';
 if(['upload-failed','local-failed'].includes(status.phase))return 'Retry pending · automatic checks continue while ARS is running';
 if(status.phase==='never')return 'First scheduled backup pending';
 const due=Date.parse(status.nextDailyAt);
 if(status.phase!=='verified'||!Number.isFinite(due))return 'Next backup time unconfirmed';
 return due<=now?'Daily backup due · waiting for the next safe run':'Next daily backup due: '+new Date(due).toLocaleString();
}
