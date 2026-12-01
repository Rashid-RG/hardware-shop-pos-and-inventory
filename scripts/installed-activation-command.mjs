import {installedActivationEnabled,installedActivationBlocker} from './installed-activation-policy.mjs';
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
export const activationStages=Object.freeze({
 'checking-prerequisites':'Checking permanent storage and prerequisites',
 'checking-release-pair':'Verifying signed release and installed version',
 'checking-compatibility-images':'Checking isolated dependency images',
 'preparing-compatibility-images':'Preparing isolated dependency images',
 'preflight-reviewed':'Preflight review completed',
 'verifying-releases':'Rechecking release integrity',
 'stopping-billing':'Stopping POS safely',
 'recovering':'Reviewing interrupted update',
 'creating-final-backup':'Creating final protected backup',
 'verifying-final-compatibility':'Testing backup and both versions in isolation',
 'switching-release':'Selecting the verified update',
 'verifying-candidate':'Verifying candidate startup',
 'rolling-back':'Selecting previous version',
 'verifying-previous':'Verifying previous version',
 'retaining-restart-evidence':'Retaining authenticated restart evidence',
 'closing-maintenance':'Closing protected maintenance',
 'restarting-pos':'Restarting and checking billing',
 'complete':'Operational readiness verified'
});
export function parseActivationCommand(args){
 if(args.length===1&&args[0]==='--capabilities')return {mode:'capabilities'};
 if(args.length===2&&args[0]==='--review'&&version(args[1]))return {mode:'review',candidateVersion:args[1]};
 if(args.length===4&&args[0]==='--install'&&version(args[1])&&args[2]==='--confirmation'&&args[3]==='INSTALL VERIFIED UPDATE')return {mode:'install',candidateVersion:args[1],confirmation:args[3]};
 if(args.length===4&&args[0]==='--recover'&&/^[a-f0-9]{32}$/.test(args[1])&&args[2]==='--confirmation'&&args[3]==='RECOVER VERIFIED UPDATE')return {mode:'recover',recoveryId:args[1],confirmation:args[3]};
 throw Error('Exact candidate version or recovery ID and explicit desktop approval required.');
}
export async function executeActivationCommand(args,{run,emit,mintFds}={}){
 const command=parseActivationCommand(args);
 if(typeof emit!=='function'||typeof run!=='function')throw Error('Native activation command host required.');
 if(command.mode==='capabilities'){
  emit({schema:1,type:'capabilities',installationEnabled:installedActivationEnabled,reason:installedActivationBlocker});return;
 }
 if(['install','recover'].includes(command.mode)&&!installedActivationEnabled)throw Error(installedActivationBlocker);
 const result=await run({candidateVersion:command.candidateVersion,recoveryId:command.recoveryId,confirmation:command.confirmation,reviewOnly:command.mode==='review',mintFds,onProgress(event){
  const label=Object.hasOwn(activationStages,event?.stage)?activationStages[event.stage]:null;
  if(!label)throw Error('Unknown native update stage.');
  emit({schema:1,type:'progress',stage:event.stage,label});
 }});
 if(command.mode==='review'){
  if(result?.preflightPassed!==true||result.activationAllowed!==false||result.operationalReady!==false)throw Error('Preflight result unverified.');
  emit({schema:1,type:'result',mode:'review',preflightPassed:true,operationalReady:false});
 }else{
  if(result?.operationalReady!==true||!['completed','rolled-back'].includes(result.status)||!version(result.version)||!Number.isSafeInteger(result.pid)||result.pid<1||!/^[a-f0-9]{32}$/.test(result.id||'')||!/^[a-f0-9]{64}$/.test(result.digest||'')||(command.mode==='install'&&result.status==='completed'&&result.version!==command.candidateVersion)||(command.mode==='recover'&&result.id!==command.recoveryId))throw Error('Operational restart result unverified.');
  emit({schema:1,type:'result',mode:command.mode,status:result.status,version:result.version,operationalReady:true});
 }
}
