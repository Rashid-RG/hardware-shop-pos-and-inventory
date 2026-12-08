// Native entry for the existing protected cloud selection coordinator.
// Production execution stays disabled until installed Windows acceptance.
import {realpath} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export const cloudSelectionEnabled=false;
export const cloudSelectionBlocker='Installed Windows cloud recovery acceptance is required.';
export function parseCloudSelectionArguments(args){
 if(args.length===1&&args[0]==='--status')return Object.freeze({mode:'status'});
 const [recoveryId,mode,confirmation,...extra]=args;
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(recoveryId||'')||!['select','rollback','resume-restart'].includes(mode))throw Error('Managed cloud recovery request required.');
 const expected=mode==='select'?'SELECT VERIFIED CLOUD CANDIDATE':mode==='rollback'?'ROLL BACK VERIFIED CLOUD CANDIDATE':'REOPEN VERIFIED CLOUD RECOVERY';
 if(confirmation!==expected||(mode==='resume-restart'?extra.length!==1||!/^[a-f0-9]{64}$/.test(extra[0]):extra.length!==0))throw Error('Explicit cloud recovery confirmation required.');
 return Object.freeze({recoveryId,mode,confirmation:mode==='resume-restart'?'SELECT VERIFIED CLOUD CANDIDATE':confirmation,verifyReadiness:true,operationalConfirmation:'REOPEN VERIFIED CLOUD RECOVERY',...(mode==='resume-restart'?{authorizationDigest:extra[0]}:{})});
}
async function main(){
 const options=parseCloudSelectionArguments(process.argv.slice(2));
 if(options.mode==='status'){
  console.log(JSON.stringify({schema:1,kind:'windows-cloud-selection-policy',enabled:cloudSelectionEnabled,blocker:cloudSelectionEnabled?null:cloudSelectionBlocker}));
  return;
 }
 if(!cloudSelectionEnabled)throw Error(cloudSelectionBlocker);
 if(process.platform!=='win32')throw Error('Installed Windows recovery required.');
 const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const {runWindowsCloudProtectedSelection}=await import('./windows-cloud-protected-selection.mjs');
 const controller=new AbortController(),interrupt=()=>controller.abort();
 process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
 try{
  const {mode,...request}=options;
  const result=await runWindowsCloudProtectedSelection({root,signal:controller.signal,...request});
  controller.signal.throwIfAborted();
  if(result.status!=='operational'||result.operationalReady!==true||result.protectedReadinessVerified!==true||result.recoveryId!==request.recoveryId||!['candidate','previous'].includes(result.selection)||!Number.isSafeInteger(result.processId)||result.processId<1)throw Error('Operational cloud recovery not verified.');
  console.log(JSON.stringify({schema:1,kind:'windows-cloud-selection-result',...result}));
 }finally{process.off('SIGINT',interrupt);process.off('SIGTERM',interrupt);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Cloud recovery blocked. Retain maintenance evidence.');process.exitCode=1;});
