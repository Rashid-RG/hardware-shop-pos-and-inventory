import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat,readFile,mkdir,mkdtemp,realpath,rename,rm,statfs} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {resolveBackupRclone} from './backup-rclone.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {withDriveBackupLock} from './drive-backup-lock.mjs';
const exec=promisify(execFile);
const remote='ars-encrypted:daily',backing='ars-drive:ARS-Backups';
const validStem=s=>typeof s==='string'&&s.length<=160&&/^ars-[a-z0-9_-]+-(with-uploads|database-only)$/.test(s);
export function recoveryMembers(stem){
 if(!validStem(stem))throw Error('Invalid encrypted backup name.');
 const files=[stem+'.dump',stem+'.dump.sha256'];
 if(stem.includes('-v2-'))files.push(stem+'.manifest.json',stem+'.manifest.json.sha256');
 if(stem.endsWith('-with-uploads'))files.push(stem+'-uploads.zip',stem+'-uploads.zip.sha256');
 return files;
}
export function parseEncryptedSets(output){
 if(typeof output!=='string'||output.length>1024*1024)throw Error('Invalid remote directory list.');
 return [...new Set(output.split(/\r?\n/).map(s=>s.replace(/\/$/,'')).filter(validStem))].sort().reverse();
}
async function runner(project){
 const exe=await resolveBackupRclone(project);
 return async(args,timeout=60000)=>{
  try{return (await exec(exe,args,{cwd:project,windowsHide:true,maxBuffer:1024*1024,timeout})).stdout;}
  catch{throw Error('Encrypted recovery command failed.');}
 };
}
async function remoteSets(run){
 const types=await run(['listremotes','--long']);
 if(!/^ars-drive:\s+drive\s*$/m.test(types)||!/^ars-encrypted:\s+crypt\s*$/m.test(types))throw Error('Encrypted backup remotes unavailable.');
 return parseEncryptedSets(await run(['lsf',remote,'--dirs-only','--max-depth','1','--crypt-remote',backing]));
}
export async function listEncryptedRecoverySets(project,backupRoot){
 return withDriveBackupLock(backupRoot,async()=>remoteSets(await runner(project)));
}
export async function firstCloudBackupVerified(backupRoot){
 try{
  const p=join(backupRoot,'drive-status.json'),s=await lstat(p);
  if(!s.isFile()||s.isSymbolicLink()||s.size>65536)return false;
  const r=JSON.parse(await readFile(p,'utf8'));
  return r.phase==='verified'&&typeof r.archive==='string'&&r.archive.endsWith('.dump')&&validStem(r.archive.slice(0,-5))&&typeof r.verifiedAt==='string'&&Number.isFinite(Date.parse(r.verifiedAt))&&Date.parse(r.verifiedAt)<=Date.now();
 }catch{return false;}
}
export async function downloadEncryptedRecoverySet({project,backupRoot,stem,stillAllowed}){
 const files=recoveryMembers(stem);
 return withDriveBackupLock(backupRoot,async canonical=>{
  if(!stillAllowed())throw Error('Host protection changed.');
  const run=await runner(project);
  if(!(await remoteSets(run)).includes(stem))throw Error('Select an existing encrypted backup.');
  const parent=join(canonical,'downloaded-recovery');
  await mkdir(parent,{recursive:false,mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const p=await lstat(parent);
  if(!p.isDirectory()||p.isSymbolicLink()||await realpath(parent)!==parent)throw Error('Invalid recovery storage.');
  const stage=await mkdtemp(join(parent,'.download-'));
  try{
   const sizes=[];
   for(const name of files){
    const source=remote+'/'+stem+'/'+name;
    const info=JSON.parse(await run(['lsjson',source,'--stat','--crypt-remote',backing]));
    if(info.IsDir!==false||!Number.isSafeInteger(info.Size)||info.Size<=0||info.Name!==name||(name.endsWith('.sha256')&&info.Size>4096)||(name.endsWith('.manifest.json')&&info.Size>16*1024*1024))throw Error('Invalid remote backup member.');
    sizes.push(info.Size);
   }
   const total=sizes.reduce((a,b)=>a+b,0);
   if(!Number.isSafeInteger(total))throw Error('Invalid recovery size.');
   const disk=await statfs(stage,{bigint:true});
   if(disk.bavail*disk.bsize<BigInt(total)+1073741824n)throw Error('Insufficient recovery disk space.');
   for(let i=0;i<files.length;i++){
    if(!stillAllowed())throw Error('Host protection changed.');
    const name=files[i],destination=join(stage,name);
    await run(['copyto',remote+'/'+stem+'/'+name,destination,'--crypt-remote',backing,'--immutable','--max-transfer',String(sizes[i]),'--cutoff-mode','hard','--retries','1'],1800000);
    const s=await lstat(destination);
    if(!s.isFile()||s.isSymbolicLink()||s.size!==sizes[i])throw Error('Downloaded backup member differs from remote size.');
   }
   await verifyBackup(join(stage,files[0]));
   if(!stillAllowed())throw Error('Host protection changed.');
   const id=randomUUID(),target=join(parent,stem+'-'+id);
   await rename(stage,target);
   return {id,archive:files[0],folder:target,verifiedAt:new Date().toISOString(),bytes:total,includesUploads:stem.endsWith('-with-uploads'),restored:false};
  }finally{await rm(stage,{recursive:true,force:true}).catch(()=>{});}
 });
}
