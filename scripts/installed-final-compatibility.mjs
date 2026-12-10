// Execute the final rehearsal under continuous installed database protection.
import {lstat,realpath,open} from 'node:fs/promises';
import {join,basename,dirname,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyPinnedFinalBackup} from './installed-final-backup.mjs';
import {runMaintenanceChild} from './database-maintenance-child.mjs';
import {runWindowsMaintenanceWorker} from './windows-maintenance-supervisor-adapter.mjs';
import {reviewCurrentWindowsMaintenanceInstallation} from './windows-maintenance-current-identity.mjs';
import {validateFinalCompatibilityReceipt} from './installed-final-compatibility-receipt.mjs';
import {selectSignedFinalRehearsal} from './windows-signed-final-rehearsal.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const image=x=>typeof x==='string'&&/^sha256:[a-f0-9]{64}$/.test(x);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const hash=b=>createHash('sha256').update(b).digest('hex');
async function read(path,maximum=65536){
 const st=await lstat(path);
 if(!st.isFile()||st.size<1||st.size>maximum||!same(await realpath(path),path))throw Error('Invalid final compatibility evidence.');
 const fd=await open(path,'r');try{
  const raw=await fd.readFile();
  if(raw.length!==st.size||[await fd.stat(),await lstat(path)].some(x=>['dev','ino','size','mtimeMs','ctimeMs'].some(k=>x[k]!==st[k])))throw Error('Compatibility evidence changed.');
  return {raw,value:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};
 }finally{await fd.close();}
}
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function retain(p,raw){
 if(!await exists(p)){
  const fd=await open(p,'wx',0o600);try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}
  if(process.platform!=='win32'){const parent=await open(dirname(p),'r');try{await parent.sync();}finally{await parent.close();}}
 }
 if(!(await read(p)).raw.equals(raw))throw Error('Retained compatibility evidence differs.');
}
export function createFinalCompatibilityHost({loc,toolProject,native,releaseHost,mintFds,windowsImages,correctedToolkit}={}){
 if(!loc||loc.platform!==process.platform||!isAbsolute(toolProject||'')||typeof native?.assertMutex!=='function'||typeof releaseHost?.verifyRelease!=='function')throw Error('Trusted installed compatibility host required.');
 return async({binding,previous,candidate,archiveRoot,expected,scope})=>{
  const check=async()=>{
   if(scope.signal.aborted||await scope.assertActive()!==true||await native.assertMutex()!==true||scope.signal.aborted)throw Error('Final compatibility protection lost.');
   return true;
  };
  await check();
  if(binding?.id!==basename(archiveRoot)||!hex(binding.backup)||binding.previous!==previous.digest||binding.candidate!==candidate.digest||!same(archiveRoot,join(loc.state,'installed-update-recovery',binding.id)))throw Error('Final compatibility archive binding mismatch.');
  const folder=join(archiveRoot,'final-backup');
  await verifyPinnedFinalBackup({folder,binding,expected,scope});
  const receipt=await read(join(folder,'final-backup.json'),16*1024*1024);
  const record=receipt.value,entry=record.entries.find(x=>x.name===record.archive);
  if(hash(receipt.raw)!==binding.backup||!hex(entry?.sha256))throw Error('Invalid final archive identity.');
  const request={schema:1,id:binding.id,backup:binding.backup,archiveSha256:entry.sha256,previous,candidate,activationAllowed:false};
  if(loc.platform==='win32'){
   if(!image(windowsImages?.candidate)||!image(windowsImages?.previous))throw Error('Pinned Windows compatibility dependency images required.');
   request.dependencyImage=windowsImages.candidate;request.previousDependencyImage=windowsImages.previous;
  }
  const requestPath=join(archiveRoot,'compatibility-request.json'),nativePath=join(archiveRoot,'compatibility-native.json'),completion=join(archiveRoot,'compatibility-verified.json');
  const bytes=Buffer.from(JSON.stringify(request)+'\n');
  await check();await retain(requestPath,bytes);
  if(!await exists(nativePath)){
   if(await releaseHost.verifyRelease(previous)!==true||await releaseHost.verifyRelease(candidate)!==true)throw Error('Compatibility release identity mismatch.');
   await check();
   if(loc.platform==='linux'){
    if(!Array.isArray(mintFds)||mintFds.length!==2)throw Error('Inherited Mint compatibility locks required.');
    await runMaintenanceChild(scope,'/usr/bin/python3',['-E','-s','-B',join(toolProject,'scripts/mint/test-update-restore.py'),folder,'--compatibility','--installed-final'],{cwd:toolProject,inheritedFds:mintFds,timeoutMs:1200000,maxOutput:1048576});
   }else{
    const worker=await selectSignedFinalRehearsal({loc,toolProject,candidate,correctedToolkit,releaseHost,assertProtected:check});
    const identity=await reviewCurrentWindowsMaintenanceInstallation(toolProject);
    await worker.assertCurrent();
    await runWindowsMaintenanceWorker(scope,identity.executable,join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',worker.script,'-RecoveryId',binding.id,'-InstalledFinal','-CandidateStartup','-PreviousVersion','-DependencyImage',request.dependencyImage,'-PreviousDependencyImage',request.previousDependencyImage,'-Confirmation','OFFLINE RESTORE'],{cwd:toolProject,timeoutMs:1200000});
    await worker.assertCurrent();
   }
  }
  await check();
  const nativeReceipt=await read(nativePath);
  validateFinalCompatibilityReceipt(loc.platform,nativeReceipt.value,request,record.tables);
  await verifyPinnedFinalBackup({folder,binding,expected,scope});
  if(await releaseHost.verifyRelease(previous)!==true||await releaseHost.verifyRelease(candidate)!==true)throw Error('Rehearsed release changed.');
  if(!(await read(requestPath)).raw.equals(bytes)||!(await read(nativePath)).raw.equals(nativeReceipt.raw))throw Error('Compatibility evidence changed.');
  const retained=Buffer.from(JSON.stringify({schema:1,kind:'installed-final-compatibility-verified',id:binding.id,backup:binding.backup,previous:previous.digest,candidate:candidate.digest,requestDigest:hash(bytes),nativeDigest:hash(nativeReceipt.raw),activationAllowed:false})+'\n');
  await check();await retain(completion,retained);await check();return true;
 };
}
