// Disposable exercise of the two-record Windows registration transaction.
// No production registration changes. Original bytes stay in the bound pair.
import {randomUUID} from 'node:crypto';
import {lstat,realpath,readFile,open,rename} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {classifyWindowsCloudRegistration} from './windows-cloud-registration-pair.mjs';
import {assertInstalledCloudClusterScope} from './cloud-recovery-cluster-fence.mjs';
import {readWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function plainFile(p){
 const st=await lstat(p);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size<1||st.size>65536||!same(await realpath(p),p))throw Error('Invalid registration fixture member.');
 const raw=await readFile(p);
 const after=await lstat(p);
 if(raw.length!==st.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>st[k]!==after[k]))throw Error('Registration fixture changed.');
 return raw;
}
export async function switchDisposableWindowsCloudRegistration({directory,pair,direction,signal,assertProtected}={}){
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'||!isAbsolute(directory||'')||!same(resolve(directory),directory)||!['candidate','previous'].includes(direction)||!signal||typeof assertProtected!=='function')throw Error('Disposable Windows registration exercise required.');
 return switchBoundRegistration({directory,pair,direction,signal,assertProtected});
}
export async function switchInstalledWindowsCloudRegistration(client,{state,scope,direction}={}){
 if(process.platform!=='win32'||!process.env.LOCALAPPDATA||!isAbsolute(state||'')||!same(state,join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'))||!['candidate','previous'].includes(direction))throw Error('Protected installed Windows registration switch required.');
 await assertInstalledCloudClusterScope(client,scope);
 const evidence=readWindowsCloudRecoveryEvidence(state,scope.recoveryId);
 if(evidence.holdDigest!==scope.holdDigest)throw Error('Recovery registration binding differs.');
 const assertProtected=()=>assertInstalledCloudClusterScope(client,scope);
 return switchBoundRegistration({directory:state,pair:evidence.pair,direction,signal:scope.signal,assertProtected});
}
async function switchBoundRegistration({directory,pair,direction,signal,assertProtected}){
 const control=join(directory,'desktop-control'),paths={binding:join(control,'database-binding.json'),registration:join(directory,'runtime-registration.json'),installation:join(directory,'installation-identity.json')};
 const check=async()=>{
  signal.throwIfAborted();
  if(await assertProtected()!==true)throw Error('Registration protection lost.');
  signal.throwIfAborted();
  for(const p of [directory,control]){
   const st=await lstat(p);
   if(!st.isDirectory()||st.isSymbolicLink()||!same(await realpath(p),p))throw Error('Invalid registration fixture directory.');
  }
 };
 const observe=async()=>{
  await check();
  const bindingRaw=await plainFile(paths.binding),registrationRaw=await plainFile(paths.registration),installationRaw=await plainFile(paths.installation);
  const value=classifyWindowsCloudRegistration({bindingRaw,registrationRaw,installationRaw,pair});
  await check();return value;
 };
 const replace=async(key,from,to)=>{
  await check();
  if(await observe()!==from)throw Error('Registration selection changed before replacement.');
  const path=paths[key],pending=path+'.pending-'+randomUUID();
  const file=await open(pending,'wx',0o600);
  try{await file.writeFile(pair[direction][key]);await file.sync();}finally{await file.close();}
  if(await observe()!==from)throw Error('Registration selection changed before commit.');
  await rename(pending,path);
  if(await observe()!==to)throw Error('Registration commit requires review.');
 };
 let state=await observe();
 if(direction==='candidate'){
  if(state==='previous'){await replace('binding','previous','between');state='between';}
  if(state==='between')await replace('registration','between','candidate');
 }else{
  if(state==='candidate'){await replace('registration','candidate','between');state='between';}
  if(state==='between')await replace('binding','between','previous');
 }
 if(await observe()!==direction)throw Error('Registration selection not verified.');
 return Object.freeze({selection:direction,operationalRecoveryAuthorized:false,startupAllowed:false});
}
