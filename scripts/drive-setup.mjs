import {driveScope,checkBackupFolders,checkClient,authorizeClient,clientFields} from './drive-oauth.mjs';
import {execFile} from 'node:child_process';
import {lstat,mkdir,mkdtemp,link,rm,appendFile,realpath,readFile,writeFile,rename,readdir} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,sep,join} from 'node:path';
import {homedir} from 'node:os';
import {createHash,createDecipheriv,timingSafeEqual} from 'node:crypto';
import {verifyBackup} from './verify-backup.mjs';
import {recoveryMembers,parseEncryptedSets,firstCloudBackupVerified} from './cloud-recovery-download.mjs';
import {assertCloudUploadAllowed,resolveBackupRclone,managedCredentialDirectory,protectManagedCredentials,prepareManagedConfigEncryption,managedPasswordCommand,managedConfigPasswordArgs,encryptedConfigHeader} from './backup-rclone.mjs';
import {withDriveBackupLock} from './drive-backup-lock.mjs';

const run=runDriveCommand;
const validKey=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const absent=async p=>{try{await lstat(p);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}};
// Drive setup writes only protected local configuration. The response is
// cancellable, but the host remains busy until the actual work settles.
export function driveWizardRequest(method,path){
 return (method==='POST'||method==='GET') &&
  (path==='/backup/cloud-setup'||path==='/backup/cloud-reconnect');
}
export async function runDriveAuthorization(response,beginActivity,work){
 const cancel=new AbortController();
 const stop=()=>cancel.abort();
 const finish=beginActivity('background');
 response.once('close',stop);
 try{
  if(response.destroyed||response.writableEnded)throw Error('Setup closed.');
  return await work(cancel.signal);
 }finally{
  response.off('close',stop);
  finish?.(true);
 }
}
export function runDriveCommand(exe,args,input,timeout=30000,signal=undefined){
 return new Promise((ok,fail)=>{
  signal?.throwIfAborted();
  // Wait for process exit before deleting the staged credentials or releasing the lock.
  const stop=()=>{try{child.kill();}catch{/* bounded by execFile timeout */}};
  const child=execFile(exe,args,{windowsHide:true,timeout,maxBuffer:1024*1024},(error,stdout)=>{
   signal?.removeEventListener('abort',stop);
   if(error||signal?.aborted)fail(Error('Backup configuration command failed.'));
   else ok(stdout);
  });
  signal?.addEventListener('abort',stop,{once:true});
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
 const folder=managedCredentialDirectory();
 const reuseEmpty=!await absent(folder);
 if(reuseEmpty){
  await protectManagedCredentials(project,'Verify');
  if((await realpath(folder)).toLowerCase()!==folder.toLowerCase()||(await readdir(folder)).length)return {available:false,message:'Managed cloud credentials already exist or setup was interrupted. Existing settings are retained; contact support if the connection is unavailable.'};
 }
 if(!await absent(target))return {available:false,message:'Existing backup configuration detected. Its credentials are protected. Use the existing connection or contact support; this wizard never replaces it.'};
 if(!await absent(resolve(backupRoot,'drive-status.json'))||!await absent(resolve(backupRoot,'drive-history')))return {available:false,message:'Existing cloud backup history requires recovery review before changing encryption.'};
 try{await checkClient(run,project);}
 catch{return {available:false,message:'Ask the administrator to register the Google Desktop client on this Windows account. Local backups remain available.'};}
 return {available:true,exe,target,reuseEmpty};
}
export async function freshDriveSetupStatus(project,backupRoot){
 const context=await freshContext(project,backupRoot);
 return context.available?{available:true,message:'Ready to connect a new Google Drive backup or recover an existing backup on this computer.'}:{available:false,message:context.message};
}
/** Create fresh settings only. Authorize in the host browser; no tokens or
 * encryption secrets returned in command output or placed in process arguments. */
export async function configureFreshDrive({project,backupRoot,password,salt,stillAllowed,recoveryOnly=false,expectedOwnerEmail,verifyOwnerStillCurrent,expectedRecoveryAccountId=undefined,verifyRecoveryStillCurrent=undefined,signal=undefined}){
 if(!validKey(password)||!validKey(salt)||password===salt||!stillAllowed())throw Error('Invalid setup request.');
 if(expectedRecoveryAccountId!==undefined&&(!recoveryOnly||typeof expectedRecoveryAccountId!=='string'||!idPattern.test(expectedRecoveryAccountId)))throw Error('Invalid recovered Google Drive account binding.');
 if(verifyRecoveryStillCurrent!==undefined&&(!recoveryOnly||typeof verifyRecoveryStillCurrent!=='function'||expectedRecoveryAccountId===undefined))throw Error('Invalid account recovery protection.');
 const checkRecovery=async()=>{if(verifyRecoveryStillCurrent!==undefined&&!await verifyRecoveryStillCurrent())throw Error('Account recovery authorization changed.');};
 await checkRecovery();
 if(!recoveryOnly&&(!validOwnerEmail(expectedOwnerEmail)||typeof verifyOwnerStillCurrent!=='function'))throw Error('Verified business owner required for new cloud connection.');
 return withDriveBackupLock(backupRoot,async canonical=>{
 const ctx=await freshContext(project,canonical);
 if(!ctx.available)throw Error('Existing cloud configuration requires review.');
 const parent=managedCredentialDirectory();
 // Create and lock down the dedicated directory BEFORE any token is written.
 // Interrupted processes and partial settings retain the directory for review.
 signal?.throwIfAborted();
 if(ctx.reuseEmpty)await protectManagedCredentials(project,'Verify');
 else await protectManagedCredentials(project,'Create');
 if((await readdir(parent)).length)throw Error('Configuration changed.');
 if((await realpath(parent)).toLowerCase()!==parent.toLowerCase())throw Error('Redirected configuration directory.');
 const stage=await mkdtemp(resolve(parent,'.ars-drive-setup-'));
 const config=resolve(stage,'rclone.conf');
 try{
  // Only folders visible to this Google app can be detected.
  const scope=driveScope;
  await checkClient(run,project,stage,signal);
  const authorized=await authorizeClient(run,ctx.exe,config,scope,signal);
  const dirs=await run(ctx.exe,['--config',config,'lsf','ars-drive:','--dirs-only','--max-depth','1']);
  checkBackupFolders(dirs,recoveryOnly);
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
  const settings=await readConfiguration(ctx.exe,config,[],scope);
  if(clientFields(authorized['ars-drive'])!==clientFields(settings['ars-drive']))throw Error('Drive client changed.');
  const accountId=await googleAccountId(settings,recoveryOnly?undefined:expectedOwnerEmail);
  assertRecoveredDriveAccount(accountId,expectedRecoveryAccountId);
  signal?.throwIfAborted();
  if(recoveryOnly){
   await checkRecovery();
   const sets=parseEncryptedSets(await run(ctx.exe,['--config',config,'lsf','ars-encrypted:daily','--dirs-only','--max-depth','1','--crypt-remote','ars-drive:ARS-Backups']));
   if(!sets.length)throw Error('No readable managed backup sets found with the supplied keys.');
   // Record recovery-only intent BEFORE publishing the configuration. The
   // ERP blocks uploads locally because drive.file permits writing app files.
   await checkRecovery();
   signal?.throwIfAborted();
   await writeFile(resolve(parent,'recovery-only.json'),JSON.stringify({schema:1,mode:'recovery-only'}),{flag:'wx',mode:0o600});
  }
  if(!recoveryOnly&&(!stillAllowed()||!await verifyOwnerStillCurrent()))throw Error('Verified business owner changed during authorization.');
  if(!recoveryOnly)signal?.throwIfAborted();
  await writeFile(resolve(parent,'connection-binding.json'),JSON.stringify({schema:1,accountId,settingsHash:configurationHash(settings),...(recoveryOnly?{mode:'recovery-only'}:{verifiedOwnerEmail:expectedOwnerEmail})}),{flag:'wx',mode:0o600});
  await prepareManagedConfigEncryption(project);
  await encryptStagedConfig(project,ctx.exe,config,settings);
  if(!stillAllowed()||(!recoveryOnly&&!await verifyOwnerStillCurrent()))throw Error('Business owner or host protection changed before publication.');
  await checkRecovery();
  await link(config,resolve(parent,'rclone.conf'));
  await protectManagedCredentials(project,'Verify');
 }finally{
  await rm(stage,{recursive:true,force:true}).catch(()=>{});

 }
 });
}

const idPattern=/^[A-Za-z0-9_-]{5,200}$/;
// Account-recovery envelopes retain the original Drive permission ID.
// Readable encrypted names are not sufficient to accept a different account.
export function assertRecoveredDriveAccount(actual,expected){
 if(typeof actual!=='string'||!idPattern.test(actual)||expected!==undefined&&(typeof expected!=='string'||!idPattern.test(expected)||actual!==expected))throw Error('Original Google Drive account differs from recovered binding.');
 return true;
}
async function readSmall(file,max=1024*1024){
 const s=await lstat(file);
 if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>max)throw Error('Invalid managed connection evidence.');
 return readFile(file,'utf8');
}
async function readConfiguration(exe,config,passwordArgs=[],scope=driveScope,allowLegacy=false){
 // Output contains credentials; never log or return it to the HTTP client.
 const data=JSON.parse(await run(exe,['--config',config,...passwordArgs,'config','dump']));
 if(!data||Object.keys(data).sort().join(',')!=='ars-drive,ars-encrypted'||data['ars-drive']?.type!=='drive'||(data['ars-drive']?.scope!==scope&&!(allowLegacy&&data['ars-drive']?.scope==='drive'))||data['ars-encrypted']?.type!=='crypt'||data['ars-encrypted']?.remote!=='ars-drive:ARS-Backups'||typeof data['ars-encrypted']?.password!=='string'||typeof data['ars-encrypted']?.password2!=='string')throw Error('Managed connection settings require review.');
 return data;
}
export function configurationHash(settings){
 const entries=Object.keys(settings).sort().map(name=>[name,Object.entries(settings[name]).filter(([k])=>!(name==='ars-drive'&&k==='token')).sort(([a],[b])=>a.localeCompare(b))]);
 return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}
const validOwnerEmail=value=>typeof value==='string'&&value.length<=254&&/^[^\s@<>,;:"\\]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
export function verifyGoogleDriveOwner(data,expectedEmail){
 if(data?.user?.me!==true||typeof data.user.permissionId!=='string'||!idPattern.test(data.user.permissionId))throw Error('Google identity unavailable.');
 if(expectedEmail!==undefined&&(!validOwnerEmail(expectedEmail)||!validOwnerEmail(data.user.emailAddress)||data.user.emailAddress.toLowerCase()!==expectedEmail.toLowerCase()))throw Error('Google account differs from the verified business email.');
 return data.user.permissionId;
}
async function googleAccountId(settings,expectedEmail){
 const token=JSON.parse(settings['ars-drive'].token||'{}');
 if(typeof token.access_token!=='string'||!token.access_token||/[\r\n]/.test(token.access_token))throw Error('Google authorization not available.');
 const response=await fetch('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,me,emailAddress)',{headers:{Authorization:'Bearer '+token.access_token},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Google identity verification failed.');
 const data=await response.json();
 return verifyGoogleDriveOwner(data,expectedEmail);
}
export function replaceManagedDriveToken(raw,token){
 if(typeof raw!=='string'||typeof token!=='string'||/[\r\n]/.test(token))throw Error('Invalid token refresh.');
 const parsed=JSON.parse(token);
 if(typeof parsed.access_token!=='string'||!parsed.access_token||typeof parsed.refresh_token!=='string'||!parsed.refresh_token)throw Error('Incomplete Google token.');
 const sections=raw.split(/(?=^\[[^\r\n]+\]\r?$)/m);
 const drive=sections.filter(s=>/^\[ars-drive\]\r?\n/.test(s));
 if(drive.length!==1||drive[0].split(/^token[ \t]*=.*$/m).length!==2)throw Error('Original Google token record requires review.');
 return sections.map(s=>s===drive[0]?s.replace(/^token[ \t]*=.*$/m,()=> 'token = '+token):s).join('');
}
async function reconnectContext(project){
 if(process.platform!=='win32'||Object.keys(process.env).some(k=>k.toUpperCase().startsWith('RCLONE_')))throw Error('Managed Windows connection required.');
 const exe=await resolveBackupRclone(project);
 if(!isAbsolute(exe))throw Error('Verified backup utility required.');
 const parent=managedCredentialDirectory();
 await protectManagedCredentials(project,'Verify');
 const config=join(parent,'rclone.conf');
 const binding=JSON.parse(await readSmall(join(parent,'connection-binding.json'),65536));
 await assertCloudUploadAllowed();
 const original=await readSmall(config);
 const passwordArgs=await managedConfigPasswordArgs(project,config);
 // Keep existing owner key access available for legacy connections.
 const settings=await readConfiguration(exe,config,passwordArgs,driveScope,true);
 if(binding.schema!==1||!idPattern.test(binding.accountId||'')||binding.settingsHash!==configurationHash(settings))throw Error('Original account or encryption binding requires review.');
 return {exe,parent,config,binding,original,settings,passwordArgs};
}
function requireFileScopeOwner(ctx){
 if(ctx.settings['ars-drive'].scope!==driveScope||!validOwnerEmail(ctx.binding.verifiedOwnerEmail))throw Error('Original file-scoped owner connection required.');
 clientFields(ctx.settings['ars-drive']);
}
export async function managedReconnectStatus(project){
 try{
  const ctx=await reconnectContext(project);
  requireFileScopeOwner(ctx);
  return {available:true,message:'Reconnect the same Google account without changing encryption keys.'};}
 catch{return {available:false,message:'This connection needs administrator review. Older full-access connections require migration. Existing backups and settings are retained.'};}
}
async function verifyPriorCloudCopy(exe,config,root,stage,passwordArgs=[],signal=undefined){
 const statusFile=join(root,'drive-status.json'),history=join(root,'drive-history');
 if(await absent(statusFile)&&await absent(history)){
  const dirs=await run(exe,['--config',config,...passwordArgs,'lsf','ars-drive:','--dirs-only','--max-depth','1']);
  if(dirs.split(/\r?\n/).some(n=>n.trim().replace(/\/$/,'').toLowerCase()==='ars-backups'))throw Error('Existing cloud folder has no local verification evidence.');
  return;
 }
 const info=await lstat(history);
 if(!info.isDirectory()||info.isSymbolicLink())throw Error('Invalid backup history.');
 const candidates=[];
 for(const file of (await readdir(history)).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))){
  const record=JSON.parse(await readSmall(join(history,file),65536));
  if(record.phase==='verified'&&record.attemptId+'.json'===file&&typeof record.archive==='string'&&record.archive.endsWith('.dump')&&Number.isFinite(Date.parse(record.verifiedAt))&&Date.parse(record.verifiedAt)<=Date.now())candidates.push(record);
 }
 candidates.sort((a,b)=>Date.parse(b.verifiedAt)-Date.parse(a.verifiedAt));
 const previous=candidates[0];
 if(!previous)throw Error('No previously verified cloud backup available.');
 const stem=previous.archive.slice(0,-5),files=recoveryMembers(stem);
 await verifyBackup(join(root,files[0]));
 const list=join(stage,'verified-members.txt');
 await writeFile(list,files.join('\n')+'\n',{flag:'wx'});
 // Read-only comparison; never upload, delete or repair a remote during reconnect.
 await run(exe,['--config',config,...passwordArgs,'check',root,'ars-encrypted:daily/'+stem,'--crypt-remote','ars-drive:ARS-Backups','--files-from-raw',list,'--download'],undefined,1800000,signal);
}
export async function reconnectManagedDrive({project,backupRoot,stillAllowed,signal=undefined}){
 return withDriveBackupLock(backupRoot,async root=>{
  if(!stillAllowed())throw Error('Host protection changed.');
  const ctx=await reconnectContext(project),stage=await mkdtemp(join(ctx.parent,'.ars-reconnect-'));
  try{
   const fresh=join(stage,'fresh.conf'),candidate=join(stage,'candidate.conf');
   requireFileScopeOwner(ctx);
   const data=await authorizeClient(run,ctx.exe,fresh,driveScope,signal,ctx.settings['ars-drive']);
   if(await googleAccountId(data,ctx.binding.verifiedOwnerEmail)!==ctx.binding.accountId)throw Error('A different Google account was authorized.');
   const source=ctx.passwordArgs.length?serializeManagedSettings(ctx.settings):ctx.original;
   await writeFile(candidate,replaceManagedDriveToken(source,data['ars-drive'].token),{flag:'wx',mode:0o600});
   if(ctx.passwordArgs.length)await encryptStagedConfig(project,ctx.exe,candidate,await readConfiguration(ctx.exe,candidate));
   if(configurationHash(await readConfiguration(ctx.exe,candidate,ctx.passwordArgs))!==ctx.binding.settingsHash)throw Error('Encryption settings changed.');
   await verifyPriorCloudCopy(ctx.exe,candidate,root,stage,ctx.passwordArgs,signal);
   const finalSettings=await readConfiguration(ctx.exe,candidate,ctx.passwordArgs);
   if(configurationHash(finalSettings)!==ctx.binding.settingsHash||await googleAccountId(finalSettings,ctx.binding.verifiedOwnerEmail)!==ctx.binding.accountId)throw Error('Connection identity changed.');
   await protectManagedCredentials(project,'Verify');
   if(!stillAllowed()||await readSmall(ctx.config)!==ctx.original||await resolveBackupRclone(project)!==ctx.exe)throw Error('Original connection changed.');
   // Replace only the managed config after all checks; failure retains original.
   signal?.throwIfAborted();
   await rename(candidate,ctx.config);
  }finally{await rm(stage,{recursive:true,force:true}).catch(()=>{});}
 });
}

export function serializeManagedSettings(settings){
 if(!settings||Object.keys(settings).sort().join(',')!=='ars-drive,ars-encrypted')throw Error('Invalid managed settings.');
 return ['ars-drive','ars-encrypted'].map(name=>'['+name+']\n'+Object.entries(settings[name]).map(([key,value])=>{
  if(!/^[a-z][a-z0-9_]*$/.test(key)||typeof value!=='string'||/[\r\n\0]/.test(value))throw Error('Invalid managed configuration value.');
  return key+' = '+value;
 }).join('\n')).join('\n\n')+'\n';
}
async function encryptStagedConfig(project,exe,config,settings){
 const args=['--config',config,'--password-command',managedPasswordCommand(project),'--ask-password=false'];
 await run(exe,[...args,'config','encryption','set']);
 if(!encryptedConfigHeader(await readSmall(config)))throw Error('Credential encryption was not completed.');
 await run(exe,[...args,'config','encryption','check']);
 const verified=await readConfiguration(exe,config,args.slice(2),settings['ars-drive'].scope);
 if(configurationHash(verified)!==configurationHash(settings)||verified['ars-drive'].token!==settings['ars-drive'].token)throw Error('Encrypted configuration differs from original.');
}

// rclone's documented obscure format is reversible AES-CTR, not encryption
// at rest. Format reference: rclone/fs/config/obscure/obscure.go.
// Only decode the two managed 32-byte hex keys AFTER DPAPI config access,
// exact local binding validation and remote account/backup verification.
export function revealManagedCryptKey(value){
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{107}$/.test(value))throw Error('Managed encryption key format differs.');
 const bytes=Buffer.from(value,'base64url');
 if(bytes.length!==80||bytes.toString('base64url')!==value)throw Error('Managed encryption key format differs.');
 const key=Buffer.from('9c935b48730a554d6bfd7c63c886a92bd390198eb8128afbf4de162b8b95f638','hex');
 // Public upstream format key, never a business secret.
 const d=createDecipheriv('aes-256-ctr',key,bytes.subarray(0,16)),plain=Buffer.concat([d.update(bytes.subarray(16)),d.final()]);
 try{const result=plain.toString('utf8');if(!validKey(result))throw Error('Managed encryption key format differs.');return result;}
 finally{plain.fill(0);}
}
// Resume discovery without writing a configuration or opening a new OAuth
// session. An upload block alone is insufficient evidence of a complete setup.
export function matchRecoveryDrive(binding,settings,accountId,keys){
 if(binding?.schema!==1||binding.mode!=='recovery-only'||!idPattern.test(accountId||'')||
    binding.accountId!==accountId||settings?.['ars-drive']?.scope!==driveScope||
    binding.settingsHash!==configurationHash(settings))throw Error('Recovery connection changed.');
 if(keys!==undefined){
  if(keys?.driveAccountId!==accountId||!validKey(keys.password)||!validKey(keys.salt)||keys.password===keys.salt||
     revealManagedCryptKey(settings['ars-encrypted'].password)!==keys.password||
     revealManagedCryptKey(settings['ars-encrypted'].password2)!==keys.salt)
   throw Error('Original account or backup keys differ.');
 }
 // Internal only. The Google token may refresh while a listing is running.
 return createHash('sha256').update(JSON.stringify([binding.accountId,binding.settingsHash])).digest('hex');
}
export async function verifyRecoveryDrive(project,keys=undefined){
 if(process.platform!=='win32'||Object.keys(process.env).some(k=>k.toUpperCase().startsWith('RCLONE_')))
  throw Error('Managed Windows connection required.');
 const parent=managedCredentialDirectory(),config=join(parent,'rclone.conf');
 await protectManagedCredentials(project,'Verify');
 const marker=JSON.parse(await readSmall(join(parent,'recovery-only.json'),4096));
 const binding=JSON.parse(await readSmall(join(parent,'connection-binding.json'),65536));
 if(marker.schema!==1||marker.mode!=='recovery-only'||binding.mode!=='recovery-only'||
    !encryptedConfigHeader(await readSmall(config)))throw Error('Complete protected recovery connection required.');
 const exe=await resolveBackupRclone(project),args=await managedConfigPasswordArgs(project,config);
 if(!isAbsolute(exe)||!args.length)throw Error('Protected backup utility required.');
 const settings=await readConfiguration(exe,config,args);
 if(binding.settingsHash!==configurationHash(settings))throw Error('Recovery settings changed.');
 return matchRecoveryDrive(binding,settings,await googleAccountId(settings),keys);
}

export async function withVerifiedManagedRecoveryKeys({project,backupRoot,expectedOwnerEmail,assertCurrent,work}){
 if(!validOwnerEmail(expectedOwnerEmail)||typeof assertCurrent!=='function'||typeof work!=='function')throw Error('Verified recovery key access required.');
 const check=async()=>{if(await assertCurrent()!==true)throw Error('Recovery owner protection changed.');};
 return withDriveBackupLock(backupRoot,async root=>{
  await check();
  if(!await firstCloudBackupVerified(root))throw Error('Complete a verified cloud backup first.');
  const ctx=await reconnectContext(project);
  if(!ctx.passwordArgs.length||!encryptedConfigHeader(ctx.original)||ctx.binding.verifiedOwnerEmail?.toLowerCase()!==expectedOwnerEmail.toLowerCase())throw Error('Original encrypted owner connection required.');
  const stage=await mkdtemp(join(root,'.ars-recovery-key-review-'));
  try{
   await verifyPriorCloudCopy(ctx.exe,ctx.config,root,stage,ctx.passwordArgs);
   await check();
   const current=await reconnectContext(project);
   if(current.binding.settingsHash!==ctx.binding.settingsHash||current.binding.accountId!==ctx.binding.accountId||current.binding.verifiedOwnerEmail!==ctx.binding.verifiedOwnerEmail||await googleAccountId(current.settings,expectedOwnerEmail)!==ctx.binding.accountId)throw Error('Original cloud account changed.');
   const password=revealManagedCryptKey(current.settings['ars-encrypted'].password),salt=revealManagedCryptKey(current.settings['ars-encrypted'].password2);
   if(password===salt)throw Error('Invalid original encryption pair.');
   await check();
   const result=await work({password,salt,driveAccountId:current.binding.accountId});
   await check();return result;
  }finally{await rm(stage,{recursive:true,force:true}).catch(()=>{});}
 });
}

// Display the account verified at setup, not a claim of live OAuth access.
// Never expose configuration, token, crypt keys or provider identifiers.
export async function savedDriveOwner(project,email){
 if(!validOwnerEmail(email))return null;
 try{
  const {binding}=await reconnectContext(project);
  return binding.verifiedOwnerEmail?.toLowerCase()===email.toLowerCase()?email:null;
 }catch{return null;}
}

// Unlike the saved connection label, this is a live owner check. Do not
// expose OAuth credentials, the configuration or the account ID to the UI.
export async function verifyBusinessDriveConnection(project,ownerEmail,accountId){
 if(!validOwnerEmail(ownerEmail)||typeof accountId!=='string'||!idPattern.test(accountId))throw Error('Verified business owner required.');
 const ctx=await reconnectContext(project);
 if(!ctx.passwordArgs.length||!encryptedConfigHeader(ctx.original)||
    ctx.binding.verifiedOwnerEmail?.toLowerCase()!==ownerEmail.toLowerCase()||ctx.binding.accountId!==accountId)
   throw Error('Original protected Drive connection required.');
 assertRecoveredDriveAccount(await googleAccountId(ctx.settings,ownerEmail),accountId);
 return ctx.binding.settingsHash;
}

// A check of credentials held outside Windows. Only return a fixed summary.
// The owner-bound Drive lock also checks the last recorded remote copy.
export async function checkSavedRecoveryKit({mode,submitted,loadRecord,verifyOriginal}){
 const validPair=k=>validKey(k?.password)&&validKey(k?.salt)&&k.password!==k.salt;
 if(typeof verifyOriginal!=='function'||(mode!=='keys'&&mode!=='code'))throw Error('Invalid recovery check.');
 if(mode==='keys'?!validPair(submitted):typeof loadRecord!=='function')throw Error('Recovery material required.');
 // Fetch the account record through the approved device only. Never send
 // original keys or the saved code to the remote service.
 const saved=mode==='code'?await loadRecord():submitted;
 if(!validPair(saved))throw Error('Invalid recovery material.');
 let matched=false;
 await verifyOriginal(async current=>{
  if(matched||!validPair(current)||typeof current.driveAccountId!=='string'||!idPattern.test(current.driveAccountId))throw Error('Original Drive required.');
  const equal=timingSafeEqual(Buffer.from(saved.password+saved.salt,'hex'),Buffer.from(current.password+current.salt,'hex'));
  if(!equal||(mode==='code'&&saved.driveAccountId!==current.driveAccountId))throw Error('Recovery check failed.');
  matched=true;
 });
 if(!matched)throw Error('Incomplete recovery check.');
 return Object.freeze({checked:true,mode,operationalRecoveryAuthorized:false});
}
