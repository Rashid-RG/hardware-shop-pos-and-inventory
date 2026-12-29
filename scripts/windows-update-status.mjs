// Read-only native status. No native coordinator, database or shutdown imports.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkDesktopFeed} from './desktop-update-monitor.mjs';
import {installedActivationEnabled} from './installed-activation-policy.mjs';
import {resolveWindowsLaunchSelection} from './resolve-installed-operational-release.mjs';
const stable=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
// The original shortcut remains installed after switching releases.
 // Read the authorized current selection, never infer it from staged folders.
 // This is observation only; no receipt here grants activation.
export async function readWindowsUpdateStatus({state,project,check=checkDesktopFeed,loc={state,control:join(state,'desktop-control'),runtime:join(state,'runtime'),platform:'win32'}}){
 if(loc.platform!=='win32'||loc.state!==state)throw Error('Installed Windows status paths required.');
 const present=async p=>{try{await lstat(p);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}};
 const current=async()=>{
  const pending=join(loc.control,'installed-update-pending.json');
  if(await present(pending))throw Error('Interrupted update requires recovery review.');
  const selected=await resolveWindowsLaunchSelection(loc,{maintenance:true});
  if(selected.managed){
   if(await present(pending))throw Error('Interrupted update requires recovery review.');
   return {project:selected.project,version:selected.version,digest:selected.digest,serverDigest:selected.serverDigest};
  }
  const p=join(project,'package.json'),st=await lstat(p),actual=await realpath(p);
  if(!st.isFile()||st.size<1||st.size>65536||(process.platform==='win32'?actual.toLowerCase()!==p.toLowerCase():actual!==p))throw Error('Invalid installed package.');
  const version=JSON.parse(await readFile(p,'utf8')).version;
  if(!stable(version))throw Error('Invalid installed version.');
  if(await present(pending))throw Error('Interrupted update requires recovery review.');
  return {project,version,digest:null,serverDigest:null};
 };
 const before=await current(),installedVersion=before.version;
 const base={schema:1,type:'windows-update-status',installedVersion,installationEnabled:installedActivationEnabled};
 try{
  // Keep the trusted original downloader, but compare with the currently
  // authorized installed version. A concurrent switch invalidates the result.
  const result=await check(state,project,'windows',installedVersion);
  const after=await current();
  if(after.project!==before.project||after.version!==before.version||after.digest!==before.digest||after.serverDigest!==before.serverDigest)throw Error('Installed selection changed during update check.');
  if(result?.state==='unconfigured'&&['missing-feed','missing-trust','invalid-config','invalid-feed','invalid-trust'].includes(result.configurationIssue))return {...base,state:'unconfigured',configurationIssue:result.configurationIssue};
  if(result?.state==='available'&&stable(result.version)){
   const a=installedVersion.split('.').map(Number),b=result.version.split('.').map(Number),i=b.findIndex((v,j)=>v!==a[j]);
   if(i>=0&&b[i]>a[i])return {...base,state:'available',version:result.version,...(typeof result.notes==='string'&&result.notes?{notes:result.notes.slice(0,640)}:{})};
  }
  if(result?.state==='current')return {...base,state:'current'};
 }catch{}
 return {...base,state:'unavailable'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA||process.argv.length!==2)throw Error('Installed Windows status only.');
  console.log(JSON.stringify(await readWindowsUpdateStatus({state:join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),project:fileURLToPath(new URL('../',import.meta.url))})));
 }catch{console.error('Installed update status unavailable.');process.exitCode=1;}
}
