// Read-only native review; never stops the POS or authorizes recovery.
import {join,resolve,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {realpath,lstat,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {reviewCurrentWindowsMaintenanceInstallation} from './windows-maintenance-current-identity.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {inspectUnclaimedCloudMaintenanceRequest} from './cloud-recovery-maintenance-request.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
export function validateNativeCloudReviewRegistration({root,runtime,installation,registration,bindingRaw}){
 const record=parse(registration);
 if(record.schema!==1||!['windows-fresh-runtime-registration','windows-migrated-runtime-registration'].includes(record.kind)||!same(record.project,root)||!same(record.runtime,runtime)||record.desktopSid!==installation.desktopSid||record.originalConfigurationRetained!==true||record.activationAllowed!==false||record.installationIdentityDigest!==installation.identityDigest||record.databaseBindingDigest!==hash(bindingRaw))throw Error('Registered recovery runtime differs.');
 const db=validateInstalledDatabaseBinding('win32',parse(bindingRaw));
 return Object.freeze({database:db.database,systemIdentifier:db.systemIdentifier,databaseOid:db.databaseOid});
}
export async function reviewNativeCloudRequest(root,requestId){
 if(process.platform!=='win32'||!isAbsolute(process.env.LOCALAPPDATA||'')||process.env.ARS_RUNTIME_ROOT!==undefined)throw Error('Registered Windows recovery review required.');
 const state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),runtime=join(state,'runtime'),control=join(state,'desktop-control'),backups=join(runtime,'backups');
 for(const p of [state,runtime,control,backups]){
  const s=await lstat(p);
  if(!s.isDirectory()||s.isSymbolicLink()||!same(await realpath(p),p))throw Error('Invalid registered recovery directory.');
 }
 const installation=await reviewCurrentWindowsMaintenanceInstallation(root);
 const registrationPath=join(state,'runtime-registration.json'),bindingPath=join(control,'database-binding.json');
 const registration=readBoundFile(registrationPath,65536),bindingRaw=readBoundFile(bindingPath,65536);
 const db=validateNativeCloudReviewRegistration({root,runtime,installation,registration,bindingRaw});
 const request=requestId==='--discover'?await discoverNativeCloudRequests(backups,db):await inspectUnclaimedCloudMaintenanceRequest(backups,requestId,db);
 const current=await reviewCurrentWindowsMaintenanceInstallation(root);
 if(current.identityDigest!==installation.identityDigest||current.desktopSid!==installation.desktopSid||!readBoundFile(registrationPath,65536).equals(registration)||!readBoundFile(bindingPath,65536).equals(bindingRaw))throw Error('Registered recovery identity changed.');
 return Object.freeze({schema:1,kind:requestId==='--discover'?'windows-cloud-request-discovery':'windows-cloud-request-review',...request});
}
// Discovery never chooses between different verified requests.
export async function discoverNativeCloudRequests(backups,db){
 const dir=join(backups,'cloud-recovery-handoffs');
 const result=(status,request=null)=>Object.freeze({status,request,operationalRecoveryAuthorized:false});
 let st;
 try{st=await lstat(dir);}catch(e){if(e.code==='ENOENT')return result('none');throw e;}
 if(!st.isDirectory()||st.isSymbolicLink()||!same(await realpath(dir),dir))throw Error('Invalid recovery request directory.');
 const entries=await readdir(dir);
 if(entries.length>512)throw Error('Recovery request inventory requires review.');
 const ids=entries.filter(n=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.json$/.test(n)).sort();
 const valid=[];
 for(const name of ids){
  const id=name.slice(0,-5);
  if(entries.includes(id+'.claimed.json'))continue;
  try{valid.push(await inspectUnclaimedCloudMaintenanceRequest(backups,id,db));}catch(e){if(!/Invalid or expired recovery handoff|Recovery request or registered target changed|Recovery request already claimed/.test(e.message))throw e;}
 }
 if(valid.length>1)return result('multiple');
 if(valid.length===0)return result('none');
 const current=await inspectUnclaimedCloudMaintenanceRequest(backups,valid[0].requestId,db);
 if(current.requestDigest!==valid[0].requestDigest)throw Error('Recovery request changed during discovery.');
 if(JSON.stringify(entries.sort())!==JSON.stringify((await readdir(dir)).sort()))throw Error('Recovery inventory changed.');
 return result('ready',current);
}
async function main(){
 if(process.argv.length!==3)throw Error('Exact recovery request identifier required.');
 const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 console.log(JSON.stringify(await reviewNativeCloudRequest(root,process.argv[2])));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Recovery request review blocked. No shutdown or restoration authorized.');process.exitCode=1;});
