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
 return {exe,args:['--config',config]};
}
