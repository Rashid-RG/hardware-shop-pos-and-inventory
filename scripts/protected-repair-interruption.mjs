// Internal primitive for a future native coordinator holding the launcher mutex.
// Never clears evidence or authorizes switching. No production CLI.
import {open,lstat,realpath,readFile} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const flags=['activationAllowed','startupAllowed','repairApplied','rollbackAllowed'];
async function plain(path,dir){
 const stat=await lstat(path);
 if(!(dir?stat.isDirectory():stat.isFile()&&stat.size>0&&stat.size<=65536))throw Error('Invalid repair evidence path: unexpected member type or size.');
 if(!same(await realpath(path),path))throw Error('Invalid repair evidence path: canonical path mismatch.');
 return stat;
}
export async function retainProtectedRepairInterruption(state,plan,scope,assertMutex,execution){
 if(typeof state!=='string'||!isAbsolute(state)||typeof scope?.assertActive!=='function'||!scope.signal||typeof assertMutex!=='function')throw Error('Protected repair scope required.');
 if(plan?.schema!==1||plan.kind!=='windows-repair-activation-plan'||plan.observationOnly!==true||typeof plan.repairFolder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(plan.repairFolder)||typeof plan.rollbackReceiptDigest!=='string'||! /^[a-fA-F0-9]{64}$/.test(plan.rollbackReceiptDigest)||[...flags,'fileSwitchAllowed','continuousExclusionVerified','nativeHostRepairCertified'].some(k=>plan[k]!==false))throw Error('Non-authorizing repair plan required.');
 const root=resolve(state),control=join(root,'desktop-control'),folder=join(root,plan.repairFolder);
 const check=async()=>{
  if(scope.signal.aborted||await assertMutex()!==true)throw Error('Repair protection unavailable.');
  await scope.assertActive();
  if(scope.signal.aborted)throw Error('Repair protection unavailable.');
  for(const path of [root,control,folder])await plain(path,true);
 };
 const receipt=join(folder,'rollback-preparation.json');
 const readReceipt=async()=>{
  await plain(receipt,false);
  const bytes=await readFile(receipt);
  const record=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  if(hash(bytes)!==plan.rollbackReceiptDigest.toLowerCase()||record.schema!==1||record.kind!=='windows-repair-rollback-preparation'||record.repairSpecificRollbackTested!==true||flags.some(k=>record[k]!==false))throw Error('Rollback receipt mismatch.');
  return hash(bytes);
 };
 await check();
 const digest=await readReceipt();
 const marker=join(control,'repair-interrupted.json');
 let executionBinding;
 if(execution!==undefined){
  const {candidateDigest,previousDigest,project,database,databaseOid,systemIdentifier}=execution;
  if(project!==plan.previousProject||!isAbsolute(project)||previousDigest!==plan.previousBuildDigest||
     ![candidateDigest,previousDigest].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))||
     database!==scope.owner?.database||String(scope.owner.databaseOid)!==databaseOid||
     typeof systemIdentifier!=='string'||!/^\d{1,20}$/.test(systemIdentifier))throw Error('Invalid repair execution binding.');
  executionBinding={candidateDigest,previousDigest,project,database,databaseOid,systemIdentifier};
 }
 const bytes=Buffer.from(JSON.stringify({schema:1,kind:'windows-repair-interruption',phase:'pre-activation',executionBinding,repairFolder:plan.repairFolder,rollbackReceiptDigest:digest,createdAt:new Date().toISOString(),activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false})+'\n');
 await check();
 if(await readReceipt()!==digest)throw Error('Rollback receipt changed.');
 await check();
 const file=await open(marker,'wx',0o600);
 try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
 if(process.platform!=='win32'){const dir=await open(control,'r');try{await dir.sync();}finally{await dir.close();}}
 // Even on a failed post-write check, retain the marker and block startup.
 await check();
 await plain(marker,false);
 if(!(await readFile(marker)).equals(bytes)||await readReceipt()!==digest)throw Error('Repair interruption evidence changed.');
 await check();
 return Object.freeze({markerRetained:true,activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false});
}
