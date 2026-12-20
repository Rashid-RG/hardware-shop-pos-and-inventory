import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {resolve,join,isAbsolute} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const relative='installer-runtime/rclone-windows-x64/rclone.exe';
async function plain(p,directory){
 const s=await lstat(p);
 if(s.isSymbolicLink()||(directory?!s.isDirectory():!s.isFile()))throw Error('Invalid bundled backup utility path.');
 return s;
}
/** New packaged Windows releases use an explicit, release-verified executable.
 * Legacy installations and non-Windows hosts keep their existing system tool.
 * Never fall back from a present but incomplete or corrupted bundled payload. */
export async function resolveBackupRclone(project,platform=process.platform){
 if(platform!=='win32')return 'rclone';
 const root=resolve(project),runtime=join(root,'installer-runtime'),folder=join(runtime,'rclone-windows-x64'),exe=join(root,relative),manifest=join(root,'PILOT-FILES.json');
 let records;
 try{await plain(manifest,false);records=JSON.parse(await readFile(manifest,'utf8'));}
 catch(e){if(e.code!=='ENOENT')throw e;}
 const expected=records?.[relative]?.sha256;
 if(expected===undefined){
  try{await lstat(folder);throw Error('Unregistered bundled backup utility.');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  return 'rclone';
 }
 if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))throw Error('Invalid backup utility manifest.');
 await plain(root,true);await plain(runtime,true);await plain(folder,true);
 const before=await plain(exe,false);
 if(before.size<1||before.size>200*1024*1024)throw Error('Invalid backup utility size.');
 const hash=createHash('sha256');for await(const chunk of createReadStream(exe))hash.update(chunk);
 const after=await plain(exe,false);
 if(hash.digest('hex')!==expected||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino)throw Error('Bundled backup utility integrity verification failed.');
 return exe;
}

export function managedCredentialDirectory(localAppData=process.env.LOCALAPPDATA){
 if(typeof localAppData!=='string'||!isAbsolute(localAppData))throw Error('Local credential storage unavailable.');
 return join(localAppData,'RS Nextward','ARS Distributor','cloud-credentials');
}
export async function protectManagedCredentials(project,mode){
 if(process.platform!=='win32'||!['Create','Verify'].includes(mode))throw Error('Windows credential protection required.');
 try{
  await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(resolve(project),'scripts','windows-cloud-credential-acl.ps1'),'-Mode',mode],{cwd:project,windowsHide:true,timeout:30000,maxBuffer:65536});
 }catch{throw Error('Managed credential access protection could not be verified.');}
}
export async function resolveBackupRcloneArgs(project){
 const exe=await resolveBackupRclone(project);
 if(process.platform!=='win32')return {exe,args:[]};
 const folder=managedCredentialDirectory();
 try{await plain(folder,true);}catch(e){if(e.code==='ENOENT')return {exe,args:[]};throw e;}
 // An incomplete managed setup must never silently select legacy credentials.
 if(!isAbsolute(exe)||Object.keys(process.env).some(k=>k.toUpperCase().startsWith('RCLONE_')))throw Error('Managed backup environment requires review.');
 await protectManagedCredentials(project,'Verify');
 const config=join(folder,'rclone.conf'),receipt=await plain(config,false);
 if(receipt.size<1||receipt.size>1024*1024)throw Error('Managed credential file invalid.');
 return {exe,args:['--config',config,...await managedConfigPasswordArgs(project,config)]};
}

export function managedPasswordCommand(project){
 const script=join(resolve(project),'scripts','windows-cloud-config-password.ps1');
 if(/["\r\n]/.test(script))throw Error('Invalid password helper path.');
 return 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+script+'" -Mode Read';
}
export function encryptedConfigHeader(text){
 return typeof text==='string'&&text.split(/\r?\n/).map(s=>s.trim()).find(s=>s&&!s.startsWith('#'))==='RCLONE_ENCRYPT_V0:';
}
export async function managedConfigPasswordArgs(project,config){
 const key=join(managedCredentialDirectory(),'config-password.dpapi');
 let keyStat;
 try{keyStat=await plain(key,false);}catch(e){if(e.code!=='ENOENT')throw e;}
 const stat=await plain(config,false);
 if(stat.size<1||stat.size>1024*1024)throw Error('Invalid managed configuration.');
 const encrypted=encryptedConfigHeader(await readFile(config,'utf8'));
 if(!keyStat){
  if(encrypted)throw Error('Windows credential encryption key unavailable.');
  return [];
 }
 if(!encrypted||keyStat.size<1||keyStat.size>65536)throw Error('Incomplete encrypted credential setup.');
 return ['--password-command',managedPasswordCommand(project),'--ask-password=false'];
}
export async function prepareManagedConfigEncryption(project){
 await protectManagedCredentials(project,'Verify');
 try{await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(resolve(project),'scripts','windows-cloud-config-password.ps1'),'-Mode','Create'],{cwd:project,windowsHide:true,timeout:30000,maxBuffer:65536});}
 catch{throw Error('Windows credential encryption preparation failed.');}
}

export async function recoveryOnlyConnection(){
 if(process.platform!=='win32')return false;
 return checkRecoveryMode(managedCredentialDirectory());
}
export async function checkRecoveryMode(folder){
 try{await plain(folder,true);}catch(e){if(e.code==='ENOENT')return false;throw e;}
 const marker=join(folder,'recovery-only.json');
 let stat;
 try{stat=await plain(marker,false);}catch(e){
  if(e.code!=='ENOENT')throw e;
  // Preserve the upload block if the separate recovery marker goes missing.
  const file=join(folder,'connection-binding.json');
  try{stat=await plain(file,false);}catch(err){if(err.code==='ENOENT')return false;throw err;}
  if(stat.size<1||stat.size>65536)throw Error('Invalid connection binding.');
  const binding=JSON.parse(await readFile(file,'utf8'));
  if(binding.schema!==1||(binding.mode!==undefined&&binding.mode!=='recovery-only'))throw Error('Invalid connection binding.');
  return binding.mode==='recovery-only';
 }
 if(stat.size<1||stat.size>4096)throw Error('Invalid recovery-only connection evidence.');
 const data=JSON.parse(await readFile(marker,'utf8'));
 if(data.schema!==1||data.mode!=='recovery-only')throw Error('Invalid recovery-only connection evidence.');
 return true;
}
export async function assertCloudUploadAllowed(){
 if(await recoveryOnlyConnection())throw Error('Cloud recovery-only connection cannot upload or enable a schedule.');
}
