// Read-only prerequisites: never create a hold or stop the running POS.
import {lstat,realpath,readdir,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const blockers=['cloud-recovery-pending.json','installed-update-pending.json','maintenance.json','maintenance-shutdown.json','maintenance-hold.json','activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-previous.json','runtime-failed-candidate.json','switch-journal.json','runtime-migration-interrupted.json'];
// Read-only checks are repeated immediately before a fresh hold is published.
// Do not remove locks: they may be evidence of a live or interrupted backup.
export async function assertNoPendingBackupOperation(loc){
 const folder=join(loc.runtime,'backups');
 if(!same(await realpath(folder),folder)||!(await lstat(folder)).isDirectory())throw Error('Permanent backup storage not ready.');
 const blocked=new Set(['.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock']);
 if((await readdir(folder)).some(n=>blocked.has(n.toLowerCase())))throw Error('Backup or recovery operation requires review before stopping billing.');
 // Mint keeps a persistent flock file; its existence alone is not an incident.
 // Probe the existing inode without creating or deleting a file.
 if(loc.platform==='linux'){
  const probe="import os, sys, fcntl, stat\ntry:\n fd=os.open(sys.argv[1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)\nexcept FileNotFoundError:\n sys.exit(0)\ntry:\n st=os.fstat(fd)\n if not stat.S_ISREG(st.st_mode): sys.exit(2)\n fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n now=os.lstat(sys.argv[1])\n if (st.st_dev,st.st_ino)!=(now.st_dev,now.st_ino): sys.exit(2)\nfinally:\n os.close(fd)";
  try{await exec('/usr/bin/python3',['-I','-B','-c',probe,join(folder,'.mint-backup.lock')],{timeout:5000,maxBuffer:4096});}
  catch{throw Error('Mint backup lock is busy or cannot be verified before stopping billing.');}
 }
 return true;
}
export async function assertFreshCoordinatorPreflight(loc){
 if(!loc||!['win32','linux'].includes(loc.platform)||![loc.state,loc.control,loc.runtime].every(p=>typeof p==='string'&&isAbsolute(p)))throw Error('Installed coordinator paths required.');
 for(const p of [loc.state,loc.control,loc.runtime,join(loc.runtime,'uploads'),join(loc.runtime,'backups')]){
  if(!same(await realpath(p),p)||!(await lstat(p)).isDirectory())throw Error('Permanent installed runtime not ready.');
 }
 for(const p of [join(loc.runtime,'.env.local'),join(loc.control,'database-binding.json'),join(loc.state,'release-signing-public.pem')]){
  const st=await lstat(p);if(!st.isFile()||st.size<1||st.size>65536||!same(await realpath(p),p))throw Error('Installed trust or runtime evidence unavailable.');
 }
 if(loc.platform==='win32'){
  const path=join(loc.state,'runtime-registration.json'),st=await lstat(path);
  if(!st.isFile()||st.size<1||st.size>65536||!same(await realpath(path),path))throw Error('Permanent Windows runtime registration required.');
  const r=JSON.parse(await readFile(path,'utf8'));
  if(r.schema!==1||!['windows-fresh-runtime-registration','windows-migrated-runtime-registration'].includes(r.kind)||r.activationAllowed!==false||typeof r.runtime!=='string'||!same(r.runtime,loc.runtime)||r.originalConfigurationRetained!==true)throw Error('Permanent Windows runtime registration mismatch.');
 }
 if((await readdir(loc.control)).some(n=>blockers.includes(n.toLowerCase())||/^(runtime-switch-pending-|journal-history-|handoff-stage-|handoff-closure)/i.test(n)))throw Error('Existing maintenance evidence requires recovery before new update.');
 for(const name of ['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json']){try{await lstat(join(loc.runtime,name));throw Error('Writer recovery or activation requires review.');}catch(e){if(e.code!=='ENOENT')throw e;}}
 await assertNoPendingBackupOperation(loc);
 return true;
}
export async function resolveCurrentInstalledRelease(loc,toolProject,assertMutex){
 let project;
 if(loc.platform==='linux'){
  const pointer=join(loc.state,'project');
  if(!(await lstat(pointer)).isSymbolicLink())throw Error('Registered Mint release link required.');
  project=await realpath(pointer);
 }else if(loc.platform==='win32'){
  // The same read-only selection verifier used by the desktop launcher.
  // A cloud-only receipt or an interrupted managed selection may not fall
  // back to the original registered project.
  if(typeof assertMutex!=='function')throw Error('Native update mutex required.');
  const {resolveWindowsLaunchSelection}=await import('./resolve-installed-operational-release.mjs');
  const observed=await resolveWindowsLaunchSelection(loc,{maintenance:true,assertProtected:assertMutex});
  if(observed.managed)return Object.freeze({project:observed.project,version:observed.version,digest:observed.digest,serverDigest:observed.serverDigest});
  project=toolProject;
 }else throw Error('Unsupported installed platform.');
 if(!isAbsolute(project)||!same(await realpath(project),project)||!(await lstat(project)).isDirectory())throw Error('Registered current release unavailable.');
 const p=join(project,'package.json'),st=await lstat(p);
 if(!st.isFile()||st.size<1||st.size>65536||!same(await realpath(p),p))throw Error('Invalid current release package.');
 const metadata=JSON.parse(await readFile(p,'utf8'));
 if(!version(metadata.version))throw Error('Invalid installed release version.');
 return Object.freeze({project,version:metadata.version});
}
export function validateCompatibilityPrerequisites(platform,images){
 if(platform==='linux')return true;
 if(platform!=='win32'||!['candidate','previous'].every(k=>typeof images?.[k]==='string'&&/^sha256:[a-f0-9]{64}$/.test(images[k])))throw Error('Prepare trusted immutable compatibility dependency images before stopping billing.');
 return true;
}
