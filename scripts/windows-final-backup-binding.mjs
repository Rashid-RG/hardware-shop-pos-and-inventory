// Exact ordinary Windows maintenance binding. No activation permission.
import {createHash} from 'node:crypto';
import {openSync,closeSync,fstatSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {inspectWindowsRepairRuntime} from './windows-repair-runtime-binding.mjs';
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
