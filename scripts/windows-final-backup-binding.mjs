// Exact ordinary Windows maintenance binding. No activation permission.
import {createHash} from 'node:crypto';
import {openSync,closeSync,fstatSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {inspectWindowsRepairRuntime,inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
const hash=raw=>createHash('sha256').update(raw).digest('hex').toUpperCase();
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const identity=s=>[s.dev,s.ino,s.mode,s.size,s.mtimeNs,s.ctimeNs].join(':');
export function readBoundFile(file,limit){
 const before=lstatSync(file,{bigint:true});
 if(!before.isFile()||before.isSymbolicLink()||before.size<1n||before.size>BigInt(limit)||!samePath(realpathSync(file),resolve(file)))throw Error('Invalid protected update evidence.');
 const fd=openSync(file,'r');
 try{
  const opened=fstatSync(fd,{bigint:true});
  if(identity(opened)!==identity(before))throw Error('Protected update evidence changed.');
  const raw=readFileSync(fd);
  if(BigInt(raw.length)!==opened.size||identity(fstatSync(fd,{bigint:true}))!==identity(opened)||identity(lstatSync(file,{bigint:true}))!==identity(opened)||!samePath(realpathSync(file),resolve(file)))throw Error('Protected update evidence changed.');
  return raw;
 }finally{closeSync(fd);}
}
export function verifyFinalBackupBinding(root,hold,proof){
 if(!hold||!proof||hold.schema!==1||proof.schema!==1||!samePath(hold.project,root)||!samePath(proof.project,root)||hold.purpose!==undefined||proof.purpose!==undefined||
 hold.shutdownVerified!==false||proof.shutdownVerified!==true||hold.activationApproved!==false||proof.activationApproved!==false||
 !Number.isInteger(hold.pid)||hold.pid<1||hold.pid>2147483647||proof.pid!==hold.pid||typeof hold.startedUtc!=='string'||!/^[1-9][0-9]{0,18}$/.test(hold.startedUtc)||proof.startedUtc!==hold.startedUtc||
 typeof hold.requestedAt!=='string'||proof.requestedAt!==hold.requestedAt||typeof proof.completedAt!=='string'||!Number.isFinite(Date.parse(hold.requestedAt))||!Number.isFinite(Date.parse(proof.completedAt))||Date.parse(proof.completedAt)<Date.parse(hold.requestedAt))throw Error('Matching ordinary shutdown evidence required.');
}
function readBinding(root,control,expectedMaintenance,expectedConfig,runtime){
 if(!/^[A-F0-9]{64}:[A-F0-9]{64}$/.test(expectedMaintenance)||!/^[A-F0-9]{64}$/.test(expectedConfig))throw Error('Invalid expected update binding.');
 const hold=readBoundFile(join(control,'maintenance.json'),8192),proof=readBoundFile(join(control,'maintenance-shutdown.json'),8192);
 const parse=raw=>JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
 verifyFinalBackupBinding(root,parse(hold),parse(proof));
 const maintenanceDigest=hash(hold)+':'+hash(proof);
 const configRaw=readBoundFile(join(runtime,'.env.local'),65536);
 const configDigest=hash(configRaw);
 if(maintenanceDigest!==expectedMaintenance||configDigest!==expectedConfig)throw Error('Protected update binding changed.');
 return {maintenanceDigest,configDigest,configRaw};
}

export function readFinalBackupBinding(root,control,expectedMaintenance,expectedConfig){
 return readBinding(root,control,expectedMaintenance,expectedConfig,root);
}
// Installed final backup must pin the registered storage, not accept a
// caller-supplied path or infer legacy storage from incomplete registration.
export function readRegisteredFinalBackupBinding(root,loc,expectedMaintenance,expectedConfig){
 const runtimeBinding=inspectWindowsRepairRuntime(loc,root);
 const result=readBinding(root,loc.control,expectedMaintenance,expectedConfig,runtimeBinding.runtime);
 if(!isDeepStrictEqual(inspectWindowsRepairRuntime(loc,root),runtimeBinding))throw Error('Protected final backup runtime changed.');
 return Object.freeze({...result,runtimeBinding});
}

// Cloud recovery is not same-version repair. The installed supervisor stays
// bound to the original installation; shutdown and readiness belong to the
// currently authorized application release. Never infer a selected version
// from a directory name or accept an incomplete update receipt.
export async function readCloudFinalBackupBinding(root,loc,expectedMaintenance,expectedConfig,assertProtected){
 if(loc?.platform!=='win32'||typeof assertProtected!=='function')throw Error('Protected cloud backup binding required.');
 const check=async()=>{if(await assertProtected()!==true)throw Error('Cloud backup protection lost.');};
 const parse=raw=>JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
 const exists=p=>{try{lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
 const {observePriorCloudOperationalRelease}=await import('./installed-operational-restart.mjs');
 const inspect=async()=>{
  await check();
  for(const n of ['repair-operational-authorization.json','installed-update-pending.json','cloud-recovery-pending.json','cloud-operational-restart.json'])if(exists(join(loc.control,n)))throw Error('Existing recovery authorization requires dedicated review.');
  const runtimeBinding=inspectWindowsPermanentRegistration(loc,root);
  const bindingRaw=readBoundFile(join(loc.control,'database-binding.json'),65536),b=parse(bindingRaw);
  const database={database:b.database,databaseOid:b.databaseOid,systemIdentifier:b.systemIdentifier};
  const pointerPath=join(loc.control,'installed-selected-release.json'),receiptPath=join(loc.control,'installed-operational-release.json');
  const managed=exists(pointerPath);
  if(managed!==exists(receiptPath))throw Error('Incomplete prior installed release.');
  const pointer=managed?parse(readBoundFile(pointerPath,65536)):null;
  const project=pointer?.project??root;
  const pkg=parse(readBoundFile(join(project,'package.json'),65536)),version=pkg.version;
  const serverDigest=hash(readBoundFile(join(project,'dist','server.cjs'),256*1024*1024)).toLowerCase();
  if(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version)||!samePath(realpathSync(project),project)||managed&&(!samePath(project,root)&&!samePath(project,join(loc.state,'prepared-releases',version))||pointer.version!==version||pointer.serverDigest!==serverDigest))throw Error('Cloud backup selected release differs.');
  const prior=await observePriorCloudOperationalRelease(loc,{database,project,version,serverDigest,assertProtected});
  const result=readBinding(project,loc.control,expectedMaintenance,expectedConfig,runtimeBinding.runtime);
  if(!readBoundFile(join(loc.control,'database-binding.json'),65536).equals(bindingRaw)||!isDeepStrictEqual(inspectWindowsPermanentRegistration(loc,root),runtimeBinding))throw Error('Cloud backup permanent registration changed.');
  await check();return {...result,runtimeBinding,release:{project,version,serverDigest,prior}};
 };
 const first=await inspect(),second=await inspect();
 if(!isDeepStrictEqual(first,second))throw Error('Cloud backup release or runtime changed.');
 return Object.freeze(first);
}
