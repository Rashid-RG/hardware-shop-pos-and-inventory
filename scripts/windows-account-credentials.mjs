import {nativeDeviceRecord} from './native-device-store.mjs';
import {execFile} from 'node:child_process';
import {join,isAbsolute} from 'node:path';
import {lstat,realpath,readdir} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {secretValid} from '../cloud/account-broker/google-identity.mjs';
import {validateRecoveryEnvelope} from '../cloud/account-broker/recovery-envelope.mjs';
export const accountIdValid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const nameOk=x=>typeof x==='string'&&/^(pending|device|lease|recovery|mailbootstrap|mailnext|mailbinding|mailstage|mailrenew)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
export function validateAccountCredential(name,r){
 if(!nameOk(name)||!r||typeof r!=='object'||Array.isArray(r)||r.schema!==1||r.kind!==name.split('-')[0]||r.id!==name.slice(name.indexOf('-')+1))throw Error('Invalid protected account credential.');
 const base=['schema','kind','id','origin'];
 if(r.kind==='lease'){
  const fields=[...base,'deviceId','ownerId','email','previousExpiry','expiresAt'];
  const origin=new URL(r.origin);
  if(origin.protocol!=='https:'||origin.origin!==r.origin||Object.keys(r).length!==fields.length||!fields.every(k=>Object.hasOwn(r,k))||
     !accountIdValid(r.deviceId)||!ownerOk(r.ownerId)||typeof r.email!=='string'||r.email.length>254||!/^\S+@\S+$/.test(r.email)||
     !Number.isSafeInteger(r.previousExpiry)||!Number.isSafeInteger(r.expiresAt)||r.previousExpiry<=0||
     r.expiresAt<=r.previousExpiry||r.expiresAt-r.previousExpiry>30*86400)throw Error('Invalid device expiry receipt.');
  return Object.freeze({...r});
 }
 if(r.kind==='mailbinding'||r.kind==='mailstage'){
  const fields=[...base,'ownerId','email','installationId',...(r.kind==='mailbinding'?['credentialId']:[]),'userId','userCreatedAt','database','systemIdentifier','databaseOid'];
  let origin;try{origin=new URL(r.origin);}catch{throw Error('Invalid mail service origin.');}
  if(origin.protocol!=='https:'||origin.origin!==r.origin||Object.keys(r).length!==fields.length||!fields.every(k=>Object.hasOwn(r,k))||!ownerOk(r.ownerId)||!ownerOk(r.installationId)||(r.kind==='mailbinding'&&!accountIdValid(r.credentialId))||typeof r.email!=='string'||r.email.length>254||! /^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(r.email)||r.email!==r.email.toLowerCase()||typeof r.userId!=='string'||!r.userId||r.userId.length>512||typeof r.userCreatedAt!=='string'||!Number.isFinite(Date.parse(r.userCreatedAt))||new Date(r.userCreatedAt).toISOString()!==r.userCreatedAt||r.database!=='hardware_pos_ars'||typeof r.systemIdentifier!=='string'||! /^\d{1,30}$/.test(r.systemIdentifier)||typeof r.databaseOid!=='string'||! /^\d{1,20}$/.test(r.databaseOid))throw Error('Invalid managed mail owner binding.');
  return Object.freeze({...r});
 }
 if(r.kind==='mailbootstrap'||r.kind==='mailnext'||r.kind==='mailrenew'){
  const fields=[...base,'ownerId','email','installationId','token',...(r.kind==='mailnext'?['challengeId']:r.kind==='mailrenew'?['rootId','generation']:[])];
  let origin;try{origin=new URL(r.origin);}catch{throw Error('Invalid mail service origin.');}
  if(origin.protocol!=='https:'||origin.origin!==r.origin||!fields.every(k=>Object.hasOwn(r,k))||Object.keys(r).length!==fields.length||!ownerOk(r.ownerId)||!ownerOk(r.installationId)||typeof r.email!=='string'||r.email.length>254||! /^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(r.email)||r.email!==r.email.toLowerCase()||!secretValid(r.token)||(r.kind==='mailnext'&&!accountIdValid(r.challengeId))||(r.kind==='mailrenew'&&(!accountIdValid(r.rootId)||!Number.isSafeInteger(r.generation)||r.generation<1||r.generation>120)))throw Error('Invalid protected mail credential.');
  return Object.freeze({...r});
 }
 const fields=r.kind==='recovery'?[...base,'ownerId','recoveryCode','envelope']:[...base,'deviceVerifier','expiresAt',...(r.kind==='device'?['ownerId','email']:[])];
 let origin;try{origin=new URL(r.origin);}catch{throw Error('Invalid account origin.');}
 if(origin.protocol!=='https:'||origin.origin!==r.origin||Object.keys(r).length!==fields.length||!fields.every(k=>Object.hasOwn(r,k)))throw Error('Invalid protected account credential.');
 if(r.kind==='recovery'?(!secretValid(r.recoveryCode)||!ownerOk(r.ownerId)):(!secretValid(r.deviceVerifier)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=0||(r.kind==='device'&&(!ownerOk(r.ownerId)||typeof r.email!=='string'||r.email.length>254||!/^[^\s@]+@[^\s@]+$/.test(r.email)))))throw Error('Invalid protected account credential.');
 if(r.kind==='recovery'&&validateRecoveryEnvelope(r.envelope).ownerId!==r.ownerId)throw Error('Protected recovery envelope owner differs.');
 return Object.freeze({...r});
}
const ownerOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
export function createWindowsAccountCredentialStore(project,{nativeDevice=false}={}){
 if(process.platform!=='win32'||!isAbsolute(project||'')||!isAbsolute(process.env.SystemRoot||''))throw Error('Installed Windows account storage required.');
 const worker=join(project,'scripts','windows-account-credential.ps1'),exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const run=async(mode,name,input)=>{
  if(nativeDevice)return nativeDeviceRecord(project,mode,name,input);
  if(!nameOk(name)||!same(await realpath(project),project)||!same(await realpath(worker),worker)||!(await lstat(worker)).isFile()||!same(await realpath(exe),exe)||!(await lstat(exe)).isFile())throw Error('Invalid account credential worker.');
  return new Promise((resolve,reject)=>{
   const child=execFile(exe,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',worker,'-Mode',mode,'-Record',name],{windowsHide:true,timeout:30000,maxBuffer:8192},(error,stdout,stderr)=>{
    if(!error)return resolve(stdout);
    const stage=/^Protected account credential unavailable: (initialize|create-acl|verify-acl|read-pipe|protect|write-file|verify-written-acl|read-file|unprotect) \/ (owner|inheritance|acl-missing|access-rule|owner-access|redirected-directory|redirected-member|input|record|decoded-record|access-denied|io|missing|cryptographic|other)\s*$/.exec(stderr);
    reject(Error('Protected account credential unavailable'+(stage?': '+stage[1]+' / '+stage[2]:'.')));
   });
   child.stdin.on('error',()=>{});child.stdin.end(input);
  });
 };
 const read=async name=>validateAccountCredential(name,JSON.parse(await run('Read',name)));
 return Object.freeze({read,async listMailRenewalIds(){
  if(!isAbsolute(process.env.LOCALAPPDATA||''))throw Error('Windows profile unavailable.');
  const folder=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor','account-credentials');
  const stat=await lstat(folder);
  if(!stat.isDirectory()||stat.isSymbolicLink()||!same(await realpath(folder),folder))throw Error('Invalid account credential directory.');
  const names=await readdir(folder);
  if(names.length>2000)throw Error('Account credential inventory requires review.');
  const candidates=names.filter(n=>n.startsWith('mailrenew-'));
  if(candidates.length>240||candidates.some(n=>!n.endsWith('.dpapi')||!nameOk(n.slice(0,-6))))throw Error('Mail renewal inventory requires review.');
  return candidates.map(n=>n.slice('mailrenew-'.length,-6));
 },async listMailNext(){
  if(!isAbsolute(process.env.LOCALAPPDATA||''))throw Error('Windows profile unavailable.');
  const folder=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor','account-credentials');
  const stat=await lstat(folder);
  if(!stat.isDirectory()||stat.isSymbolicLink()||!same(await realpath(folder),folder))throw Error('Invalid account credential directory.');
  const names=await readdir(folder);
  if(names.length>2000)throw Error('Account credential inventory requires review.');
  const records=[];
  const candidates=names.filter(name=>name.startsWith('mailnext-'));
  if(candidates.length>16)throw Error('Mail credential inventory requires review.');
  for(const name of candidates){
   if(!name.endsWith('.dpapi')||!nameOk(name.slice(0,-6)))throw Error('Invalid mail credential inventory.');
   records.push(await read(name.slice(0,-6)));
  }
  return records;
 },async listLeases(){
  if(!isAbsolute(process.env.LOCALAPPDATA||''))throw Error('Windows profile unavailable.');
  const folder=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor','account-credentials');
  let stat;
  try{stat=await lstat(folder);}catch(e){if(e.code==='ENOENT')return [];throw e;}
  if(!stat.isDirectory()||stat.isSymbolicLink()||!same(await realpath(folder),folder))throw Error('Invalid account credential directory.');
  const names=await readdir(folder),leases=names.filter(n=>n.startsWith('lease-'));
  if(names.length>2000||leases.length>64)throw Error('Device expiry inventory requires review.');
  const results=[];
  for(const name of leases){
   if(!name.endsWith('.dpapi')||!nameOk(name.slice(0,-6)))throw Error('Invalid device expiry receipt.');
   results.push(await read(name.slice(0,-6)));
  }
  return results;
 },async listDevices(){
  if(!isAbsolute(process.env.LOCALAPPDATA||''))throw Error('Windows profile unavailable.');
  const folder=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor','account-credentials');
  let stat;
  try{stat=await lstat(folder);}catch(e){if(e.code==='ENOENT')return [];throw e;}
  if(!stat.isDirectory()||stat.isSymbolicLink()||!same(await realpath(folder),folder))throw Error('Invalid account credential directory.');
  const names=await readdir(folder);
  if(names.length>2000)throw Error('Account credential inventory requires review.');
  const devices=[];
  for(const name of names){
   if(!name.startsWith('device-'))continue;
   if(!name.endsWith('.dpapi')||!nameOk(name.slice(0,-6)))throw Error('Invalid account credential inventory.');
   // Read through the native ACL/DPAPI worker, not plaintext filesystem data.
   devices.push(await read(name.slice(0,-6)));
  }
  return devices;
 },async write(name,value){
  const record=validateAccountCredential(name,value);
  try{await run('Write',name,JSON.stringify(record));}catch(error){
   // A response can be lost after the durable write. Only exact replay is safe.
   if(!isDeepStrictEqual(await read(name).catch(()=>null),record))throw error;
  }
  if(!isDeepStrictEqual(await read(name),record))throw Error('Protected credential publication differs.');
  return true;
 }});
}
