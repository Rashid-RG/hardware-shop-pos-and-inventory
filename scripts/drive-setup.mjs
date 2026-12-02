import {execFile} from 'node:child_process';
import {lstat,mkdir,mkdtemp,link,rm,appendFile,realpath} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {homedir} from 'node:os';
import {resolveBackupRclone,managedCredentialDirectory,protectManagedCredentials} from './backup-rclone.mjs';
import {withDriveBackupLock} from './drive-backup-lock.mjs';

const validKey=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const absent=async p=>{try{await lstat(p);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}};
function run(exe,args,input,timeout=30000){
 return new Promise((ok,fail)=>{
  const child=execFile(exe,args,{windowsHide:true,timeout,maxBuffer:1024*1024},(error,stdout)=>error?fail(Error('Backup configuration command failed.')):ok(stdout));
  child.stdin.on('error',()=>{});
  child.stdin.end(input===undefined?undefined:input+'\n');
 });
}
export function parseDefaultConfigPath(output,home=homedir()){
 const lines=output.trim().split(/\r?\n/);
 if(lines.length!==2||!/^Configuration file (?:is stored at|doesn't exist, but rclone will use this path):$/.test(lines[0]))throw Error('Unexpected backup configuration location.');
 const target=lines[1];
 if(!isAbsolute(target)||/[\r\n\0]/.test(target))throw Error('Invalid backup configuration location.');
 const rel=relative(resolve(home),resolve(target));
 if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('Backup configuration must be inside the local user profile.');
 return resolve(target);
}
async function plainParents(target){
 let p=dirname(target);
 while(p!==dirname(p)){
  try{const stat=await lstat(p);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Redirected backup configuration path.');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  p=dirname(p);
 }
}
async function freshContext(project,backupRoot){
 if(process.platform!=='win32')throw Error('Installed Windows required.');
 if(Object.keys(process.env).some(k=>k.toUpperCase().startsWith('RCLONE_')))throw Error('Existing rclone environment settings require support review.');
 const exe=await resolveBackupRclone(project);
 if(!isAbsolute(exe))throw Error('Verified bundled backup utility required.');
 const target=parseDefaultConfigPath(await run(exe,['config','file']));
 await plainParents(target);
 if(!await absent(managedCredentialDirectory()))return {available:false,message:'Managed cloud credentials already exist or setup was interrupted. Existing settings are retained; contact support if the connection is unavailable.'};
 if(!await absent(target))return {available:false,message:'Existing backup configuration detected. Its credentials are protected. Use the existing connection or contact support; this wizard never replaces it.'};
 if(!await absent(resolve(backupRoot,'drive-status.json'))||!await absent(resolve(backupRoot,'drive-history')))return {available:false,message:'Existing cloud backup history requires recovery review before changing encryption.'};
 return {available:true,exe,target};
}
export async function freshDriveSetupStatus(project,backupRoot){
 const context=await freshContext(project,backupRoot);
 return context.available?{available:true,message:'Ready to connect a new Google Drive backup.'}:{available:false,message:context.message};
}
/** Create fresh settings only. Authorize in the host browser; no tokens or
 * encryption secrets returned in command output or placed in process arguments. */
export async function configureFreshDrive({project,backupRoot,password,salt,stillAllowed}){
 if(!validKey(password)||!validKey(salt)||password===salt||!stillAllowed())throw Error('Invalid setup request.');
 return withDriveBackupLock(backupRoot,async canonical=>{
 const ctx=await freshContext(project,canonical);
 if(!ctx.available)throw Error('Existing cloud configuration requires review.');
 const parent=managedCredentialDirectory();
 // Create and lock down the dedicated directory BEFORE any token is written.
 // Failure or interruption retains the directory as evidence, blocking fallback.
 await protectManagedCredentials(project,'Create');
 if((await realpath(parent)).toLowerCase()!==parent.toLowerCase())throw Error('Redirected configuration directory.');
 const stage=await mkdtemp(resolve(parent,'.ars-drive-setup-'));
 const config=resolve(stage,'rclone.conf');
 try{
  // rclone uses a loopback callback in the system browser. Full Drive
  // scope is needed to detect an existing backup folder from an older client.
  await run(ctx.exe,['--config',config,'config','create','ars-drive','drive','scope','drive','config_is_local','true','config_change_team_drive','false','--no-output'],undefined,300000);
  const dirs=await run(ctx.exe,['--config',config,'lsf','ars-drive:','--dirs-only','--max-depth','1']);
  if(dirs.split(/\r?\n/).some(n=>n.trim().replace(/\/$/,'').toLowerCase()==='ars-backups'))throw Error('Existing cloud backup folder requires original encryption keys.');
  const obscured=(await run(ctx.exe,['--config',config,'obscure','-'],password)).trim();
  const obscuredSalt=(await run(ctx.exe,['--config',config,'obscure','-'],salt)).trim();
  if(!/^[A-Za-z0-9_-]{30,200}$/.test(obscured)||!/^[A-Za-z0-9_-]{30,200}$/.test(obscuredSalt))throw Error('Encryption preparation failed.');
  await appendFile(config,'\n[ars-encrypted]\ntype = crypt\nremote = ars-drive:ARS-Backups\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = '+obscured+'\npassword2 = '+obscuredSalt+'\n',{encoding:'utf8'});
  const types=await run(ctx.exe,['--config',config,'listremotes','--long']);
  if(!/^ars-drive:\s+drive\s*$/m.test(types)||!/^ars-encrypted:\s+crypt\s*$/m.test(types))throw Error('Encryption configuration incomplete.');
  if(!stillAllowed())throw Error('Host protection changed.');
  await protectManagedCredentials(project,'Verify');
  if(!await absent(ctx.target)||!await absent(resolve(canonical,'drive-status.json'))||!await absent(resolve(canonical,'drive-history'))||await resolveBackupRclone(project)!==ctx.exe)throw Error('Configuration changed.');
  // Atomic no-replace publication on the same volume. No existing config is
  // renamed, truncated, merged or removed even in a concurrent setup race.
  const stat=await lstat(config);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024*1024)throw Error('Invalid generated configuration.');
  await link(config,resolve(parent,'rclone.conf'));
  await protectManagedCredentials(project,'Verify');
 }finally{await rm(stage,{recursive:true,force:true}).catch(()=>{});}
 });
}
