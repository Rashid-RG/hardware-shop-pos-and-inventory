// Read-only prerequisites: never create a hold or stop the running POS.
import {lstat,realpath,readdir,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const blockers=['installed-update-pending.json','maintenance.json','maintenance-shutdown.json','maintenance-hold.json','activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-previous.json','runtime-failed-candidate.json','switch-journal.json','runtime-migration-interrupted.json'];
// Read-only checks are repeated immediately before a fresh hold is published.
// Do not remove locks: they may be evidence of a live or interrupted backup.
export async function assertNoPendingBackupOperation(loc){
 const folder=join(loc.runtime,'backups');
 if(!same(await realpath(folder),folder)||!(await lstat(folder)).isDirectory())throw Error('Permanent backup storage not ready.');
 const blocked=new Set(['.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock']);
 if((await readdir(folder)).some(n=>blocked.has(n.toLowerCase())))throw Error('Backup or recovery operation requires review before stopping billing.');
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
 try{await lstat(join(loc.runtime,'.ars-writer-loss.json'));throw Error('Writer reconciliation required.');}catch(e){if(e.code!=='ENOENT')throw e;}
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
  let present=true;try{await lstat(join(loc.control,'installed-selected-release.json'));}catch(e){if(e.code!=='ENOENT')throw e;present=false;}
  if(present){
   const {inspectOperationalRelease}=await import('./installed-operational-restart.mjs');
   const observed=await inspectOperationalRelease(loc,assertMutex);
   if(!observed)throw Error('Managed release authorization missing.');
   project=observed.release.project;
  }else project=toolProject;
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
