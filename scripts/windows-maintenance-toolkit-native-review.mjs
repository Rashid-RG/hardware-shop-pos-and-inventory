// Trusted support-side observation; no candidate imports or execution.
// Bracket publisher inventory verification with independent native metadata
// observations. This is not a launch-time lock or a migration authorization.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {verifySignedToolkitInventory} from './windows-maintenance-toolkit-inventory.mjs';
const exec=promisify(execFile);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fields=['schema','kind','root','entryCount','metadataDigest','ntfsObserved','alternateStreamsAbsent','aclReviewed','executionAllowed','activationAllowed'];
export function bindNativeToolkitReview(root,signed,first,last,entryCount){
 const valid=r=>r?.schema===1&&r.kind==='windows-toolkit-filesystem-observation'&&same(root,r.root)&&Number.isSafeInteger(r.entryCount)&&r.entryCount===entryCount+1&&hex(r.metadataDigest)&&r.ntfsObserved===true&&r.alternateStreamsAbsent===true&&r.aclReviewed===true&&r.executionAllowed===false&&r.activationAllowed===false&&Object.keys(r).length===fields.length;
 if(!valid(first)||!valid(last)||fields.some(k=>first[k]!==last[k])||signed?.schema!==1||signed.kind!=='windows-maintenance-toolkit-publisher-review'||signed.signatureVerified!==true||signed.completeInventoryMatched!==true||!hex(signed.inventoryDigest)||!hex(signed.trustDigest)||signed.executionAllowed!==false||signed.migrationAllowed!==false||signed.activationAllowed!==false||signed.startupAllowed!==false)throw Error('Native toolkit review mismatch.');
 const reviewDigest=createHash('sha256').update(JSON.stringify({kind:'windows-native-signed-toolkit-observation',root,inventoryDigest:signed.inventoryDigest,trustDigest:signed.trustDigest,metadataDigest:first.metadataDigest,entryCount:first.entryCount})).digest('hex');
 return Object.freeze({...signed,kind:'windows-native-signed-toolkit-observation',root,metadataDigest:first.metadataDigest,entryCount:first.entryCount,reviewDigest,nativeFilesystemObserved:true,executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false});
}
export async function reviewNativeSignedToolkit(root,options){
 if(process.platform!=='win32'||!isAbsolute(root)||!same(await realpath(root),root))throw Error('Native Windows toolkit review required.');
 const exe=join(process.env.SystemRoot||'','System32','WindowsPowerShell','v1.0','powershell.exe');
 const script=fileURLToPath(new URL('./review-windows-toolkit-filesystem.ps1',import.meta.url));
 for(const p of [exe,script]){
  const s=await lstat(p);if(!isAbsolute(p)||!s.isFile()||s.isSymbolicLink()||!same(await realpath(p),p))throw Error('Trusted native reviewer unavailable.');
 }
 // No candidate-controlled cwd, PATH, Node options, or PowerShell profile.
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|COMSPEC|PSModulePath)$/i.test(k)&&k.toLowerCase()!=='psmodulepath'));
 const observe=async()=>{
  const {stdout,stderr}=await exec(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Root',root],{cwd:join(process.env.SystemRoot,'System32'),env,windowsHide:true,timeout:1200000,maxBuffer:16384});
  if(stderr.trim())throw Error('Native toolkit filesystem review failed.');
  return JSON.parse(stdout.trim());
 };
 // Snapshot externally supplied signature inputs before the first await.
 const proof={...options,manifest:Buffer.from(options.manifest),signature:Buffer.from(options.signature),publicKey:Buffer.from(options.publicKey),identity:{...options.identity}};
 const first=await observe(),signed=await verifySignedToolkitInventory(root,proof),last=await observe();
 return bindNativeToolkitReview(root,signed,first,last,JSON.parse(proof.manifest.toString('utf8')).entries.length);
}
