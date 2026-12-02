// Read-only native status. No native coordinator, database or shutdown imports.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkDesktopFeed} from './desktop-update-monitor.mjs';
import {installedActivationEnabled} from './installed-activation-policy.mjs';
const stable=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
export async function readWindowsUpdateStatus({state,project,check=checkDesktopFeed}){
 const installedVersion=JSON.parse(await readFile(join(project,'package.json'),'utf8')).version;
 if(!stable(installedVersion))throw Error('Invalid installed version.');
 const base={schema:1,type:'windows-update-status',installedVersion,installationEnabled:installedActivationEnabled};
 try{
  const result=await check(state,project,'windows',installedVersion);
  if(result?.state==='unconfigured'&&['missing-feed','missing-trust','invalid-config','invalid-feed','invalid-trust'].includes(result.configurationIssue))return {...base,state:'unconfigured',configurationIssue:result.configurationIssue};
  if(result?.state==='available'&&stable(result.version)){
   const a=installedVersion.split('.').map(Number),b=result.version.split('.').map(Number),i=b.findIndex((v,j)=>v!==a[j]);
   if(i>=0&&b[i]>a[i])return {...base,state:'available',version:result.version};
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
