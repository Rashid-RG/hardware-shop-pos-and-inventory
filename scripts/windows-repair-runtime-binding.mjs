// Read-only runtime identity for same-version Windows repair. A permanent
// registration is not permission to use the leftover release-local .env.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function plain(p,directory=false){
 if(!path.isAbsolute(p)||!same(path.resolve(p),p)||!same(fs.realpathSync(p),p))throw Error('Invalid repair runtime path.');
 const st=fs.lstatSync(p);
 if(directory?!st.isDirectory():!st.isFile()||st.nlink!==1)throw Error('Invalid repair runtime member.');
 return st;
}
function snapshot(p,parse=true){
 const st=plain(p);
 if(st.size<1||st.size>65536)throw Error('Invalid repair runtime evidence size.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  if(!stable(st,fs.fstatSync(fd)))throw Error('Repair runtime evidence replaced.');
  const raw=fs.readFileSync(fd);
  if(raw.length!==st.size||!stable(st,fs.fstatSync(fd))||!stable(st,plain(p)))throw Error('Repair runtime evidence changed.');
  return {digest:createHash('sha256').update(raw).digest('hex'),...(parse?{record:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))}:{})};
 }finally{fs.closeSync(fd);}
}
export function inspectWindowsRepairRuntime(loc,project){
 if(loc?.platform!=='win32'||!path.isAbsolute(loc.state||'')||!same(loc.control,path.join(loc.state,'desktop-control')))throw Error('Managed Windows repair runtime required.');
 for(const p of [loc.state,loc.control,project])plain(p,true);
 // Versioned installed updates have their own signed release-selection
 // protocol. Do not reinterpret a selected release as same-version repair.
 for(const name of ['installed-selected-release.json','installed-operational-release.json','installed-update-pending.json']){
  if(exists(path.join(loc.control,name)))throw Error('Managed release selection requires its dedicated recovery workflow.');
 }
 const registration=path.join(loc.state,'runtime-registration.json'),runtime=path.join(loc.state,'runtime');
 if(fs.readdirSync(loc.state).some(n=>/^(?:\.fresh-runtime-|\.migration-runtime-)/i.test(n)))throw Error('Incomplete runtime registration requires recovery.');
 if(!exists(registration)){
  if(exists(runtime))throw Error('Incomplete runtime registration requires recovery.');
  plain(path.join(project,'.env.local'));
  return Object.freeze({mode:'legacy',runtime:project});
 }
 plain(runtime,true);
 const relative=path.relative(project,runtime),reverse=path.relative(runtime,project);
 const outside=r=>r==='..'||r.startsWith('..'+path.sep)||path.isAbsolute(r);
 if(!outside(relative)||!outside(reverse))throw Error('Repair runtime overlaps the application.');
 for(const n of ['uploads','backups'])plain(path.join(runtime,n),true);
 plain(path.join(runtime,'.env.local'));
 return inspectWindowsPermanentRegistration(loc,project);
}
export function inspectWindowsPermanentRegistration(loc,project){
 const registration=path.join(loc.state,'runtime-registration.json'),runtime=path.join(loc.state,'runtime');
 const reg=snapshot(registration),identity=snapshot(path.join(loc.state,'installation-identity.json')),binding=snapshot(path.join(loc.control,'database-binding.json'));
 const r=reg.record,i=identity.record;
 if(r?.schema!==1||!['windows-fresh-runtime-registration','windows-migrated-runtime-registration'].includes(r.kind)||!same(r.project,project)||!same(r.runtime,runtime)||typeof r.desktopSid!=='string'||!/^S-1-\d+(?:-\d+)+$/.test(r.desktopSid)||r.originalConfigurationRetained!==true||r.activationAllowed!==false||!hex(r.databaseBindingDigest)||r.databaseBindingDigest!==binding.digest||r.installationIdentityDigest!==identity.digest||i?.schema!==1||i.kind!=='windows-installation-identity-observation'||!same(i.installation,project)||i.desktopSid!==r.desktopSid||i.runtimeExcluded!==true||i.applicationRemovalAllowed!==false||i.databaseDeletionAllowed!==false)throw Error('Permanent repair runtime registration mismatch.');
 return Object.freeze({mode:'permanent',runtime,registrationDigest:reg.digest,installationIdentityDigest:identity.digest});
}
// Discover the immutable installation from retained registration, not from
// the executing module's directory. Observation only: a different toolkit
// is NOT permitted to execute merely because the original can be resolved.
export function resolveWindowsRegisteredOriginal(loc){
 if(loc?.platform!=='win32'||!path.isAbsolute(loc.state||'')||!same(loc.control,path.join(loc.state,'desktop-control'))||!same(loc.runtime,path.join(loc.state,'runtime')))throw Error('Managed Windows installation required.');
 for(const p of [loc.state,loc.control,loc.runtime])plain(p,true);
 const registration=path.join(loc.state,'runtime-registration.json');
 const before=snapshot(registration),project=before.record?.project;
 if(typeof project!=='string'||!path.isAbsolute(project)||!same(path.resolve(project),project))throw Error('Registered original installation required.');
 plain(project,true);
 const outside=(a,b)=>{const r=path.relative(a,b);return r==='..'||r.startsWith('..'+path.sep)||path.isAbsolute(r);};
 if(!outside(project,loc.state)||!outside(loc.state,project))throw Error('Original installation overlaps permanent state.');
 const proof=inspectWindowsPermanentRegistration(loc,project);
 if(proof.registrationDigest!==before.digest||snapshot(registration).digest!==before.digest)throw Error('Original registration changed.');
 return Object.freeze({originalProject:project,...proof});
}
// Preserve the existing execution restriction until independently signed
// toolkit selection, native acceptance and durable migration are implemented.
export function resolveWindowsCoordinatorRoots(loc,toolProject){
 const original=resolveWindowsRegisteredOriginal(loc);
 if(!same(original.originalProject,toolProject))throw Error('Replacement maintenance toolkit is not authorized.');
 return Object.freeze({...original,toolProject:original.originalProject});
}
// The native mutex owner independently validates the current Windows SID,
// registered path and Docker identity. JS evidence alone is not native proof.
export function assertNativeRepairRuntime(local,native){
 if(!local||native?.schema!==1||native.kind!=='windows-repair-runtime-observation'||native.activationAllowed!==false||native.mode!==local.mode||!same(native.runtime,local.runtime)||(local.mode==='permanent'&&(native.registrationDigest!==local.registrationDigest||native.installationIdentityDigest!==local.installationIdentityDigest)))throw Error('Native repair runtime binding mismatch.');
 return true;
}

// The runtime binding must come from the same backup rehearsal and plan,
// not from a fresh registration or the presence of a directory alone.
export function assertRepairPlanRuntime(loc,project,folder,plan){
 const local=inspectWindowsRepairRuntime(loc,project);
 if(local.mode==='legacy'){
  if(plan?.runtimeBinding!==undefined)throw Error('Registered repair plan cannot fall back to legacy storage.');
  return true;
 }
 if(!/^repair-preparation-[a-f0-9]{32}$/.test(folder||'')||plan?.repairFolder!==folder||!same(plan.previousProject,project))throw Error('Registered repair folder mismatch.');
 const runtime=plan.runtimeBinding;
 if(runtime?.schema!==1||runtime.kind!=='windows-registered-repair-backup-plan'||runtime.recoveryId!==plan.recoveryId||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$/.test(runtime.recoveryId||'')||!same(runtime.runtime,local.runtime)||runtime.registrationDigest!==local.registrationDigest||runtime.installationIdentityDigest!==local.installationIdentityDigest||runtime.activationAllowed!==false||runtime.runtimeActivated!==false||runtime.registeredDatabaseBindingMatched!==true||runtime.runtimeInventoryMatched!==true||runtime.recoveryEvidenceMatched!==true)throw Error('Registered repair plan runtime mismatch.');
 const root=path.join(loc.state,folder);
 const obs=snapshot(path.join(root,'backup-observation.json'));
 const receipt=snapshot(path.join(root,'rollback-preparation.json'));
 const backup=snapshot(path.join(loc.state,'update-recovery',runtime.recoveryId,'protected-final-backup.json'));
 if(obs.record?.kind!=='windows-repair-backup-observation'||obs.record.backupEvidenceMatched!==true||obs.record.activationAllowed!==false||obs.record.recoveryId!==runtime.recoveryId||!isDeepStrictEqual(obs.record.runtimeBinding,runtime)||!isDeepStrictEqual(receipt.record?.runtimeBinding,runtime)||plan.rollbackReceiptDigest?.toLowerCase()!==receipt.digest||plan.repairEvidenceDigests?.['backup-observation.json']?.toLowerCase()!==obs.digest||backup.digest!==runtime.protectedBackupDigest||!isDeepStrictEqual(backup.record?.runtimeBinding,local)||backup.record?.kind!=='windows-protected-final-backup'||backup.record.backupSetVerified!==true||backup.record.locksObserved!==true||backup.record.activationAllowed!==false||backup.record.configDigest?.toLowerCase()!==runtime.configurationDigest||snapshot(path.join(loc.control,'database-binding.json')).digest!==runtime.databaseBindingDigest||snapshot(path.join(local.runtime,'.env.local'),false).digest!==runtime.configurationDigest)throw Error('Registered repair backup runtime evidence mismatch.');
 return true;
}
