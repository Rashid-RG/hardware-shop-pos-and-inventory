// Download-only coordinator. No extraction, database migration, or activation.
import {lstat,realpath,mkdir,mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {execFile,fork} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,verify,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
const run=promisify(execFile);
import {fetchSignedUpdate} from './download-signed-update.mjs';
import {readDesktopFeedConfig} from './desktop-update-monitor.mjs';
function isNewer(current,offered){
 if(![current,offered].every(v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/.test(v)))return false;
 const a=current.split('.').map(Number),b=offered.split('.').map(Number),i=b.findIndex((v,j)=>v!==a[j]);return i>=0&&b[i]>a[i];
}
async function plainDirectory(path){
 const info=await lstat(path);
 const canonical=await realpath(path);
 if(!info.isDirectory()||info.isSymbolicLink()||(process.platform==='win32'?canonical.toLowerCase()!==resolve(path).toLowerCase():canonical!==resolve(path)))throw Error('Invalid update storage directory.');
}
export async function verifyDownloadedBundle(bundle,platform,version,trust){
 await plainDirectory(bundle);
 const archive=platform==='windows'?'release.zip':'release.tar.gz';
 for(const [name,limit] of [['manifest.json',65536],['manifest.sig',16384],[archive,512*1024*1024]]){
  const info=await lstat(join(bundle,name));if(!info.isFile()||info.isSymbolicLink()||info.size<=0||info.size>limit)throw Error('Invalid bundle file.');
 }
 const manifest=await readFile(join(bundle,'manifest.json')),signature=await readFile(join(bundle,'manifest.sig'));
 if(!verify('sha256',manifest,await readFile(trust),signature))throw Error('Invalid signature.');
 const data=JSON.parse(manifest.toString('utf8'));
 if(data.product!=='ARS Distributor'||data.platform!==platform||data.version!==version||! /^[a-f0-9]{64}$/.test(data.sha256))throw Error('Manifest mismatch.');
 const hash=createHash('sha256');for await(const bytes of createReadStream(join(bundle,archive)))hash.update(bytes);
 if(hash.digest('hex')!==data.sha256)throw Error('Bundle checksum mismatch.');
 return data;
}
async function stageVerifiedBundle({state,project,platform,version,bundle,trust}){
 await verifyDownloadedBundle(bundle,platform,version,trust);
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>['path','systemroot','windir','comspec','pathext','temp','tmp','home','userprofile','localappdata','appdata','lang','lc_all','tmpdir','node_extra_ca_certs'].includes(key.toLowerCase())));
 const windows=platform==='windows';
 const executable=windows?'powershell.exe':'/usr/bin/python3';
 const args=windows?['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(project,'scripts','inspect-windows-release.ps1'),'-Stage','-VerifiedBundle',bundle,'-ExpectedVersion',version]:['-E','-s','-B',join(project,'scripts','mint','stage-update.py'),join(bundle,'manifest.json'),join(bundle,'manifest.sig'),join(bundle,'release.tar.gz')];
 const {stdout}=await run(executable,args,{cwd:project,env,windowsHide:true,maxBuffer:4*1024*1024});
 if(windows&&!stdout.includes('ARS_SOURCE_STAGED'))throw Error('Staging receipt unavailable.');
 const target=join(state,'staged-releases',version);await plainDirectory(target);
 return {phase:windows?'source-staged':'build-staged',stagedAt:new Date().toISOString()};
}
// Observe a retained prepared candidate with the same signed-source and
// fingerprint checks used by the native coordinator. Never grants activation.
export async function inspectPreparedWindowsBuild({state,project,version}){
 if(!/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/.test(version))throw Error('Invalid prepared version.');
 const target=join(state,'prepared-releases',version);
 try{await lstat(target);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 try{
  await plainDirectory(state);await plainDirectory(join(state,'prepared-releases'));await plainDirectory(target);
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>['path','systemroot','windir','comspec','pathext','temp','tmp','home','userprofile','localappdata','appdata'].includes(key.toLowerCase())));
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(project,'scripts','review-windows-installed-release.ps1'),'-Project',target,'-Version',version,'-Role','candidate'],{cwd:project,env,windowsHide:true,maxBuffer:4*1024*1024});
  const receipt=JSON.parse(stdout.trim());
  if(receipt?.schema!==1||receipt.activationAllowed!==false||receipt.version!==version||receipt.provenance!=='signed-source-and-local-build'||typeof receipt.project!=='string'||receipt.project.toLowerCase()!==target.toLowerCase()||! /^[a-f0-9]{64}$/.test(receipt.digest)||! /^[a-f0-9]{64}$/.test(receipt.serverDigest))throw Error('Prepared review receipt invalid.');
  return {phase:'build-staged',stagedAt:new Date().toISOString()};
 }catch{const error=Error('Retained prepared release requires review; no files replaced.');error.stderr='ARS_PREPARATION_FAILURE=fingerprint';throw error;}
}
export async function prepareWindowsBuild({state,project,version}){
 const retained=await inspectPreparedWindowsBuild({state,project,version});if(retained)return retained;
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>['path','systemroot','windir','comspec','pathext','temp','tmp','home','userprofile','localappdata','appdata'].includes(key.toLowerCase())));
 const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(project,'scripts','verify-windows-staged-release.ps1'),'-Version',version,'-PrepareBuild','-ApprovedManagedBuild'],{cwd:project,env,windowsHide:true,maxBuffer:4*1024*1024});
 if(!stdout.includes('ARS_BUILD_PREPARED'))throw Error('Build preparation receipt unavailable.');
 await plainDirectory(join(state,'prepared-releases',version));
 return {phase:'build-staged',stagedAt:new Date().toISOString()};
}
// Keep network, stream and file-writer errors out of the Windows POS process.
// The worker has no database, session, signing-key or activation credentials.
// Wait for close (also on cancellation) before removing any partial output.
async function downloadInWindowsWorker(project,{feed,publicKey,expectedVersion,output,signal,onProgress}){
 signal.throwIfAborted();
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  ['path','systemroot','windir','temp','tmp','node_extra_ca_certs'].includes(key.toLowerCase())));
 await new Promise((resolve,reject)=>{
  const child=fork(join(project,'scripts','download-signed-update.mjs'),
   ['--windows-desktop-bundle',feed,expectedVersion,publicKey,output],
   {cwd:project,env,execArgv:[],windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  let failed=false,complete=false;
  const stop=()=>{
   failed=true;
   if(child.pid && child.exitCode===null && child.signalCode===null){
    try{child.kill();}catch{/* Close remains authoritative. */}
   }
  };
  const deadline=setTimeout(stop,360000);
  child.on('error',()=>{failed=true;});
  child.once('close',(code,term)=>{
   clearTimeout(deadline);
   signal.removeEventListener('abort',stop);
   if(code!==0||term||failed||!complete||signal.aborted)return reject(Error('Windows download did not complete.'));
   resolve();
  });
  child.on('message',msg=>{
   if(failed||signal.aborted)return;
   if(complete)return stop();
   if(msg?.type==='complete'&&msg.version===expectedVersion&&msg.available===true){complete=true;return;}
   const {receivedBytes,totalBytes,bytesPerSecond}=msg||{};
   const bounded=n=>Number.isSafeInteger(n)&&n>=0&&n<=512*1024*1024;
   if(msg?.type!=='progress'||!bounded(receivedBytes)||(totalBytes!==null&&(!bounded(totalBytes)||totalBytes<receivedBytes))||
       !Number.isSafeInteger(bytesPerSecond)||bytesPerSecond<0)return stop();
   try{onProgress({receivedBytes,totalBytes,bytesPerSecond});}catch{stop();}
  });
  signal.addEventListener('abort',stop,{once:true});
  if(signal.aborted)stop();
 });
 signal.throwIfAborted();
 // Worker messages alone are never proof of a verified download.
 await verifyDownloadedBundle(output,'windows',expectedVersion,publicKey);
 signal.throwIfAborted();
 return {available:true,version:expectedVersion,output};
}
export function createDesktopDownload({state,project=process.cwd(),platform,currentVersion,download=platform==='windows'?options=>downloadInWindowsWorker(project,options):fetchSignedUpdate,configReader=readDesktopFeedConfig,stage=stageVerifiedBundle,build=prepareWindowsBuild,inspectPrepared=inspectPreparedWindowsBuild}){
 let status={phase:'idle',version:null,receivedBytes:0,totalBytes:null,bytesPerSecond:0},active=null,controller=null,stopped=false;
 async function recordFailure(phase,error){
  const match=typeof error?.stderr==='string'&&error.stderr.match(/ARS_PREPARATION_FAILURE=(runtime|inputs|signature|manifest|checksum|extraction|dependencies|build|fingerprint)\b/);
  const reason=match?match[1]:'unclassified';
  const version=status.version;
  // Keep the operation in its in-progress phase until diagnostic I/O settles.
  // A terminal failure must not invite a retry while the old worker is active.
  try{
   await plainDirectory(state);
   await writeFile(join(state,'diagnostic-update-'+randomUUID()+'.log'),JSON.stringify({time:new Date().toISOString(),phase,reason,version})+'\n',{flag:'wx',mode:0o600});
  }catch{}
  status={...status,phase,failureReason:reason};
 }
 function applyPreparationReceipt(result,expected){
  if(!result||result.phase!==expected)throw Error('Invalid release preparation receipt.');
  const {failureReason,...previous}=status;
  status={...previous,phase:expected,...(typeof result.stagedAt==='string'&&Number.isFinite(Date.parse(result.stagedAt))?{stagedAt:result.stagedAt}:{})};
 }
 async function perform(version,signal){
  let attempt;
  try{
   await plainDirectory(state);
   const config=await configReader(state);
   if(!config)throw Error('Trusted feed unavailable.');
   const root=join(state,'update-downloads');await mkdir(root,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});await plainDirectory(root);
   attempt=await mkdtemp(join(root,'download-'));
   const output=join(attempt,'bundle');
   const result=await download({feed:config.feed,publicKey:config.trust,platform,expectedVersion:version,output,signal,onProgress:progress=>{if(controller?.signal===signal&&!signal.aborted&&status.version===version&&['checking-signature','downloading'].includes(status.phase)){status={...status,receivedBytes:progress.receivedBytes,totalBytes:progress.totalBytes,bytesPerSecond:progress.bytesPerSecond,phase:'downloading'};}}});
   signal.throwIfAborted();
   if(result.available!==true||result.version!==version)throw Error('Signed release changed.');
   // Keep only a verified bundle. Display paths locally; never accept paths from the browser.
   status={...status,phase:'verified',bytesPerSecond:0,finishedAt:new Date().toISOString(),bundleFolder:output};
  }catch(e){
   if(attempt)await rm(attempt,{recursive:true,force:true}).catch(()=>{});
   status={...status,phase:signal.aborted?'cancelled':'failed',bytesPerSecond:0,finishedAt:new Date().toISOString()};
  }
 }
 return {
  status:()=>({...status}),
  start(version){
   if(stopped||active||!isNewer(currentVersion,version))return false;
   if(['verified','source-staged','build-staged','stage-failed','build-failed','backup-ready','backup-failed'].includes(status.phase)&&status.version===version)return false;
   controller=new AbortController();status={phase:'checking-signature',version,receivedBytes:0,totalBytes:null,bytesPerSecond:0};
   active=perform(version,controller.signal).finally(()=>{active=null;controller=null;});return true;
  },
  // One approved signed offer through isolated build preparation on Windows
  // or Mint. No backup, shutdown or activation.
  prepareOneClick(version){
   if(stopped||!['windows','linux-mint'].includes(platform)||active||!isNewer(currentVersion,version))return false;
   const windows=platform==='windows';
   const resumable=windows?['verified','stage-failed','source-staged','build-failed']:['verified','stage-failed'];
   const resume=status.version===version&&resumable.includes(status.phase)&&!!status.bundleFolder;
   if(status.version===version&&['build-staged','backup-ready','backup-failed'].includes(status.phase))return false;
   if(resume&&!status.bundleFolder)return false;
   const control=new AbortController();controller=control;
   const signal=control.signal;
   if(!resume)status={phase:'checking-signature',version,receivedBytes:0,totalBytes:null,bytesPerSecond:0};
   active=(async()=>{
    if(windows&&!resume){
     try{
      const retained=await inspectPrepared({state,project,version});
      if(signal.aborted){status={...status,phase:'cancelled',finishedAt:new Date().toISOString()};return;}
      if(retained){applyPreparationReceipt(retained,'build-staged');return;}
     }catch(error){if(!signal.aborted)await recordFailure('build-failed',error);else status={...status,phase:'cancelled',finishedAt:new Date().toISOString()};return;}
    }
    if(!resume)await perform(version,signal);
    if(signal.aborted||status.version!==version)return;
    if(['verified','stage-failed'].includes(status.phase)){
     status={...status,phase:'staging'};
     try{
      const config=await configReader(state);signal.throwIfAborted();
      if(!config)throw Error('Trusted feed unavailable.');
      const result=await stage({state,project,platform,version,bundle:status.bundleFolder,trust:config.trust});
      applyPreparationReceipt(result,windows?'source-staged':'build-staged');
     }catch(error){await recordFailure('stage-failed',error);return;}
    }
    if(!windows||signal.aborted||!['source-staged','build-failed'].includes(status.phase))return;
    status={...status,phase:'building'};
    try{
     const result=await build({state,project,version});
     if(result?.phase!=='build-staged')throw Error('Invalid Windows build preparation receipt.');
     applyPreparationReceipt(result,'build-staged');
    }catch(error){await recordFailure('build-failed',error);}
   })().finally(()=>{active=null;controller=null;});
   return true;
  },
  prepare(version){
   if(stopped||active||!['verified','stage-failed'].includes(status.phase)||status.version!==version||!isNewer(currentVersion,version)||!status.bundleFolder)return false;
   const bundle=status.bundleFolder;status={...status,phase:'staging'};
   active=(async()=>{try{const config=await configReader(state);if(!config)throw Error('Trusted feed unavailable.');const result=await stage({state,project,platform,version,bundle,trust:config.trust});applyPreparationReceipt(result,platform==='windows'?'source-staged':'build-staged');}catch(error){await recordFailure('stage-failed',error);}})().finally(()=>{active=null;});return true;
  },
  prepareBuild(version){
   if(stopped||platform!=='windows'||active||!['source-staged','build-failed'].includes(status.phase)||status.version!==version||!isNewer(currentVersion,version))return false;
   status={...status,phase:'building'};
   active=(async()=>{try{const result=await build({state,project,version});applyPreparationReceipt(result,'build-staged');}catch(error){await recordFailure('build-failed',error);}})().finally(()=>{active=null;});return true;
  },
  prepareBackup(version,backup){
   if(stopped||active||!['build-staged','backup-failed','backup-ready'].includes(status.phase)||status.version!==version||!isNewer(currentVersion,version)||typeof backup!=='function')return false;
   // A repeat attempt must never expose a stale receipt as a successful new backup.
   const {backupAt:previousBackupAt,recoveryFolder:previousRecoveryFolder,quiesced:previousQuiesced,activationApproved:previousApproval,...remaining}=status;
   status={...remaining,phase:'backing-up',activationApproved:false,quiesced:false};
   active=(async()=>{try{
    const result=await backup({state,project,platform,version});
    if(result?.activationApproved!==false||result.quiesced!==false||typeof result.backupAt!=='string'||!Number.isFinite(Date.parse(result.backupAt))||typeof result.recoveryFolder!=='string'||!result.recoveryFolder.startsWith(version+'-')||! /^[a-zA-Z0-9_.-]{1,220}$/.test(result.recoveryFolder))throw Error('Invalid verified preflight receipt.');
    status={...status,backupAt:result.backupAt,recoveryFolder:result.recoveryFolder,phase:'backup-ready'};
   }catch{status={...status,phase:'backup-failed'};}})().finally(()=>{active=null;});return true;
  },
  cancel(){if(!controller||!['checking-signature','downloading'].includes(status.phase))return false;controller.abort();return true;},
  // Wait for the current operation without cancelling it or closing the service.
  async waitForIdle(){await active;},
  async stop(){stopped=true;controller?.abort();await active;}
 };
}
