import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat,readFile,mkdir,mkdtemp,realpath,rename,rm,statfs,writeFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {resolveBackupRcloneArgs} from './backup-rclone.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {withDriveBackupLock} from './drive-backup-lock.mjs';
import {managedArchiveCaptureTime} from './installed-cloud-backup-policy.mjs';
const exec=promisify(execFile);
const remote='ars-encrypted:daily',backing='ars-drive:ARS-Backups';
const uuidPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validStem=s=>typeof s==='string'&&s.length<=160&&/^ars-[a-z0-9_-]+-(with-uploads|database-only)$/i.test(s);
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
// A name provides a capture-time hint, never evidence of upload success.
export function describeRecoverySets(sets,now=Date.now()){
 const entries=[...new Set(sets)].filter(validStem).map(stem=>{
  const time=managedArchiveCaptureTime(stem+'.dump');
  return {stem,capturedAt:time!==null&&time<=now?new Date(time).toISOString():null,includesUploads:stem.endsWith('-with-uploads')};
 });
 entries.sort((a,b)=>(b.capturedAt||'').localeCompare(a.capturedAt||'')||a.stem.localeCompare(b.stem));
 const dated=entries.filter(x=>x.capturedAt!==null);
 // Never silently choose between same-time backups from different hosts.
 const latest=dated.length&&(!dated[1]||dated[0].capturedAt!==dated[1].capturedAt)?dated[0]:null;
 return {entries,latest};
}
async function runner(project){
 const {exe,args:prefix}=await resolveBackupRcloneArgs(project);
 return async(args,timeout=60000)=>{
  try{return (await exec(exe,[...prefix,...args],{cwd:project,windowsHide:true,maxBuffer:1024*1024,timeout})).stdout;}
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
// One lock covers the remote listing and local verified history observation.
// Remote directories never grant deletion authority. Keep all copies during
// any retained downloaded-recovery inventory, including unknown entries.
export async function inspectEncryptedCloudRetention(project,backupRoot,stillAllowed){
 if(typeof stillAllowed!=='function')throw Error('Bound retention review required.');
 return withDriveBackupLock(backupRoot,async canonical=>{
  const check=()=>{if(stillAllowed()!==true)throw Error('Retention review protection changed.');};
  check();const sets=await remoteSets(await runner(project));check();
  const folder=join(canonical,'drive-history'),history=[];
  let names=[];
  try{const s=await lstat(folder);if(!s.isDirectory()||s.isSymbolicLink()||await realpath(folder)!==folder)throw Error('Invalid backup history directory.');names=await readdir(folder);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  if(names.length>50000||names.some(n=>!uuidPattern.test(n.slice(0,-5))||!n.endsWith('.json')))throw Error('Backup history requires review.');
  for(const name of names){
   check();const p=join(folder,name),s=await lstat(p);
   if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size<1||s.size>65536||await realpath(p)!==p)throw Error('Invalid backup history.');
   const raw=await readFile(p),after=await lstat(p);
   if(['dev','ino','size','mtimeMs','ctimeMs'].some(k=>s[k]!==after[k])||raw.length!==s.size)throw Error('Backup history changed.');
   const h=JSON.parse(raw.toString('utf8'));
   if(h.attemptId+'.json'!==name)throw Error('Backup history identity differs.');
   history.push(h);
  }
  let recoveryActive=false;
  try{await lstat(join(canonical,'downloaded-recovery'));recoveryActive=true;}catch(e){if(e.code!=='ENOENT')throw e;}
  check();
  const {planCloudRetention}=await import('./cloud-retention-policy.mjs');
  const plan=planCloudRetention({sets,history,recoveryActive});
  check();return plan;
 });
}
export async function firstCloudBackupVerified(backupRoot){
 try{
  const p=join(backupRoot,'drive-status.json'),s=await lstat(p);
  if(!s.isFile()||s.isSymbolicLink()||s.size>65536)return false;
  const r=JSON.parse(await readFile(p,'utf8'));
  return r.phase==='verified'&&typeof r.archive==='string'&&r.archive.endsWith('.dump')&&validStem(r.archive.slice(0,-5))&&typeof r.verifiedAt==='string'&&Number.isFinite(Date.parse(r.verifiedAt))&&Date.parse(r.verifiedAt)<=Date.now();
 }catch{return false;}
}
export async function downloadEncryptedRecoverySet({project,backupRoot,stem,stillAllowed,latest=false}){
 if(latest?stem!==undefined:!validStem(stem))throw Error('Invalid recovery selection.');
 return withDriveBackupLock(backupRoot,async canonical=>{
  if(!stillAllowed())throw Error('Host protection changed.');
  const run=await runner(project);
  const sets=await remoteSets(run);
  if(latest){const choice=describeRecoverySets(sets).latest;if(!choice)throw Error('Latest dated backup is ambiguous or unavailable.');stem=choice.stem;}
  if(!sets.includes(stem))throw Error('Select an existing encrypted backup.');
  const files=recoveryMembers(stem);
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
   const verifiedAt=new Date().toISOString();
   const checksums={};
   for(const name of files.filter(n=>n.endsWith('.sha256')))checksums[name]=(await readFile(join(stage,name),'utf8')).trim();
   await writeFile(join(stage,'recovery-receipt.json'),JSON.stringify({schema:1,id,stem,verifiedAt,bytes:total,checksums}),{flag:'wx',mode:0o600});
   await rename(stage,target);
   return {id,stem,archive:files[0],folder:target,verifiedAt,bytes:total,includesUploads:stem.endsWith('-with-uploads'),restored:false};
  }finally{await rm(stage,{recursive:true,force:true}).catch(()=>{});}
 });
}

/** Only select a retained copy by a generated ID and strict managed stem.
 * Revalidate every companion and its receipt before allowing an isolated drill.
 * The receipt is local evidence, not a signature or authorization to restore
 * untrusted SQL into an operational database. */
export async function verifiedDownloadedRecovery(backupRoot,stem,id){
 const files=recoveryMembers(stem);
 if(typeof id!=='string'||!uuidPattern.test(id))throw Error('Invalid recovery copy identifier.');
 const root=await realpath(backupRoot),parent=join(root,'downloaded-recovery'),folder=join(parent,stem+'-'+id);
 for(const p of [parent,folder]){
  const s=await lstat(p);
  if(!s.isDirectory()||s.isSymbolicLink()||await realpath(p)!==p)throw Error('Invalid recovery directory.');
 }
 const receiptPath=join(folder,'recovery-receipt.json'),receiptStat=await lstat(receiptPath);
 if(!receiptStat.isFile()||receiptStat.isSymbolicLink()||receiptStat.size>65536)throw Error('Invalid recovery receipt.');
 const receipt=JSON.parse(await readFile(receiptPath,'utf8'));
 if(receipt.schema!==1||receipt.id!==id||receipt.stem!==stem||!Number.isFinite(Date.parse(receipt.verifiedAt))||Date.parse(receipt.verifiedAt)>Date.now()||!Number.isSafeInteger(receipt.bytes)||receipt.bytes<=0||!receipt.checksums||typeof receipt.checksums!=='object')throw Error('Invalid recovery receipt.');
 const entries=await readdir(folder);
 if(entries.length!==files.length+1||files.some(n=>!entries.includes(n)))throw Error('Recovery copy members changed.');
 let bytes=0;
 for(const name of files){
  const p=join(folder,name),s=await lstat(p);
  if(!s.isFile()||s.isSymbolicLink()||s.size<=0)throw Error('Recovery member changed.');
  if(name.endsWith('.sha256')&&(s.size>4096||(await readFile(p,'utf8')).trim()!==receipt.checksums[name]))throw Error('Recovery checksum evidence changed.');
  bytes+=s.size;
 }
 if(bytes!==receipt.bytes)throw Error('Recovery copy size changed.');
 const archive=join(folder,files[0]);
 await verifyBackup(archive);
 return {id,stem,archive,verifiedAt:receipt.verifiedAt,bytes,includesUploads:stem.endsWith('-with-uploads')};
}
export async function listDownloadedRecoveryCopies(backupRoot){
 const root=await realpath(backupRoot),parent=join(root,'downloaded-recovery');
 let entries;
 try{
  const stat=await lstat(parent);
  if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(parent)!==parent)throw Error('Invalid recovery storage.');
  entries=await readdir(parent,{withFileTypes:true});
 }catch(e){if(e.code==='ENOENT')return [];throw e;}
 const copies=[];
 for(const entry of entries){
  if(!entry.isDirectory()||entry.isSymbolicLink())continue;
  const id=entry.name.slice(-36),stem=entry.name.slice(0,-37);
  if(!validStem(stem)||!uuidPattern.test(id)||entry.name!==stem+'-'+id)continue;
  // Listing does not hash large archives; full re-verification occurs at restore.
  try{
   const p=join(parent,entry.name,'recovery-receipt.json'),s=await lstat(p);
   if(!s.isFile()||s.isSymbolicLink()||s.size>65536)continue;
   const r=JSON.parse(await readFile(p,'utf8'));
   if(r.schema===1&&r.stem===stem&&r.id===id&&typeof r.verifiedAt==='string'&&Number.isFinite(Date.parse(r.verifiedAt))&&Number.isSafeInteger(r.bytes)&&r.bytes>0)copies.push({stem,id,verifiedAt:r.verifiedAt,bytes:r.bytes});
  }catch{}
 }
 return copies.sort((a,b)=>b.verifiedAt.localeCompare(a.verifiedAt)).slice(0,200);
}
