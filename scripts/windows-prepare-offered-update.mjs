import {lstat,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {assertFreshCoordinatorPreflight} from './installed-coordinator-preflight.mjs';
import {readWindowsUpdateStatus} from './windows-update-status.mjs';
import {createDesktopDownload,prepareWindowsBuild} from './desktop-update-download.mjs';
import {prepareOfferedWindowsUpdate,preparationFailureCode} from './windows-offered-update-preparation.mjs';
const emit=e=>process.stdout.write(JSON.stringify(e)+'\n');
const stages=Object.freeze({
 'Checking release signature':'preparation-signature',
 'Downloading update':'preparation-download',
 'Extracting verified release':'preparation-extraction',
 'Preparing production build':'preparation-build',
 'Verifying staged signature and preparing build':'preparation-build',
 'Downloading and verifying signed release':'preparation-download'
});
let lastStage='preparation-prerequisites';
const progress=(label,percent)=>{
 if(Object.hasOwn(stages,label))lastStage=stages[label];
 emit({schema:1,type:'progress',label,...(Number.isInteger(percent)?{percent}:{})});
};
try{
 if(process.platform!=='win32'||process.argv.length!==3)throw Error('Windows preparation only.');
 const version=process.argv[2],loc=installedStartupLocations();
 const project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const native=createWindowsNativeHost({loc,toolProject:project});
 const plain=async p=>{
  try{
   const st=await lstat(p);
   if(!st.isDirectory()||st.isSymbolicLink()||(await realpath(p)).toLowerCase()!==resolve(p).toLowerCase())throw Error('Unexpected update directory.');
   return true;
  }catch(e){if(e.code==='ENOENT')return false;throw e;}
 };
 const inventory=async v=>{
  const result={};
  for(const [key,dir] of [['staged','staged-releases'],['prepared','prepared-releases']]){
   const parent=join(loc.state,dir);
   result[key]=await plain(parent)&&await plain(join(parent,v));
  }
  return result;
 };
 const result=await native.withMutex(()=>prepareOfferedWindowsUpdate(version,{
  status:()=>readWindowsUpdateStatus({state:loc.state,project,loc}),
  preflight:async()=>{if(await native.assertMutex()!==true)throw Error('Native mutex lost.');await assertFreshCoordinatorPreflight(loc);},
  inventory,
  build:v=>prepareWindowsBuild({state:loc.state,project,version:v}),
  async prepare(v,current,report){
   const job=createDesktopDownload({state:loc.state,project,platform:'windows',currentVersion:current});
   if(!job.prepareOneClick(v))throw Error('Preparation did not start.');
   let previous='';
   const labels={'checking-signature':'Checking release signature',downloading:'Downloading update',staging:'Extracting verified release',building:'Preparing production build'};
   const timer=setInterval(()=>{
    const s=job.status(),label=labels[s.phase];
    const percent=s.phase==='downloading'&&Number.isSafeInteger(s.totalBytes)&&s.totalBytes>0&&
      Number.isSafeInteger(s.receivedBytes)&&s.receivedBytes>=0&&s.receivedBytes<=s.totalBytes
      ?Math.floor(s.receivedBytes/s.totalBytes*100):undefined;
    const key=label+':'+percent;
    if(label&&key!==previous){previous=key;report(label,percent);}
   },500);
   try{await job.waitForIdle();return job.status();}finally{clearInterval(timer);await job.stop();}
  },onProgress:progress
 }));
 emit(result);
}catch(error){
 emit({schema:1,type:'error',stage:lastStage,code:preparationFailureCode(error),message:'Update preparation failed or the offer changed. Existing installation was not stopped.'});
 process.exitCode=1;
}
