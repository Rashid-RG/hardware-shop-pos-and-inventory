export type UpdateStepState='waiting'|'active'|'complete'|'failed'|'locked';
export type UpdateStep={label:string;state:UpdateStepState};
export function updateSteps(phase:string):UpdateStep[]{
 const labels=['Signed download','Prepare release','Pre-update backup','Install update'];
 const states:UpdateStepState[]=['waiting','waiting','waiting','locked'];
 if(['checking-signature','downloading'].includes(phase))states[0]='active';
 else if(['failed','cancelled'].includes(phase))states[0]='failed';
 else if(['verified','staging','source-staged','building','build-failed','build-staged','backing-up','backup-ready','backup-failed','stage-failed'].includes(phase)){
  states[0]='complete';
  if(['staging','building'].includes(phase))states[1]='active';
  if(['stage-failed','build-failed'].includes(phase))states[1]='failed';
  if(['build-staged','backing-up','backup-ready','backup-failed'].includes(phase))states[1]='complete';
  if(phase==='backing-up')states[2]='active';
  if(phase==='backup-failed')states[2]='failed';
  if(phase==='backup-ready')states[2]='complete';
 }
 return labels.map((label,i)=>({label,state:states[i]}));
}
export function updateDownloadPercent(received:number,total:number|null):number|null{
 if(!Number.isFinite(received)||received<0||total===null||!Number.isFinite(total)||total<=0)return null;
 return Math.min(100,Math.floor(received/total*100));
}
export function updateCheckInterval(intervalMs:number|null):string{
 if(intervalMs===null||!Number.isFinite(intervalMs)||intervalMs<=0)return 'Interval not reported';
 const minutes=intervalMs/60000;
 return minutes>=60&&minutes%60===0?'Every '+minutes/60+' hour'+(minutes===60?'':'s'):minutes>=1?'Every '+Number(minutes.toFixed(1))+' min':'Every '+Number((intervalMs/1000).toFixed(1))+' sec';
}

const preparationFailures:Record<string,string>={
 runtime:'The supported Windows Node.js runtime or its matching npm executable could not be located. Contact RS Nextward support.',
 inputs:'The retained release files or trusted configuration could not be read.',
 signature:'Release signature verification failed. Do not install this release.',
 manifest:'Release identity or version verification failed.',
 checksum:'Release archive integrity verification failed.',
 extraction:'The signed release could not be safely extracted or matched to its source files.',
 dependencies:'Required locked dependencies could not be prepared. Check internet access and contact support if the issue persists.',
 build:'The isolated application build could not be completed.',
 fingerprint:'The prepared release output could not be verified.',
 unclassified:'Preparation could not be completed. Contact RS Nextward support.'
};
export function updatePreparationFailure(reason:unknown):{code:string;message:string}{
 const code=typeof reason==='string'&&Object.prototype.hasOwnProperty.call(preparationFailures,reason)?reason:'unclassified';
 return {code:'ARS-PREP-'+code.toUpperCase(),message:preparationFailures[code]};
}
