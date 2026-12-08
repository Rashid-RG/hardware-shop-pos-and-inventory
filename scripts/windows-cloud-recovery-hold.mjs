// Durable activation hold preparation only. No database switch or reopening.
// The future native coordinator must retain its mutex and independently
// revalidate the original DB, candidate, and rollback evidence before calling.
import {createHash} from 'node:crypto';
import {join,resolve,isAbsolute} from 'node:path';
import {lstat,realpath,open} from 'node:fs/promises';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {windowsCloudCandidateNames} from './windows-cloud-candidate-stage.mjs';
import {isDeepStrictEqual} from 'node:util';
const hash=raw=>createHash('sha256').update(raw).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const oid=x=>typeof x==='string'&&/^[1-9][0-9]{0,9}$/.test(x)&&BigInt(x)<=4294967295n;
const members=['cloud-recovery-protected-rollback.json','cloud-recovery-maintenance-binding.json','cloud-recovery-cutover-admission.json','cloud-candidate-intent.json','cloud-candidate-created.json','cloud-candidate-verified.json','cloud-original-database-binding.json','cloud-original-runtime-registration.json','cloud-candidate-database-binding.json','cloud-candidate-runtime-registration.json'];
export function validatePreparedCloudHandoff(record,recoveryId){
 if(record?.schema!==1||record.kind!=='windows-cloud-prepared-candidate'||record.recoveryId!==recoveryId||!isDeepStrictEqual(record.names,windowsCloudCandidateNames(recoveryId))||!oid(record.originalDatabaseOid)||!oid(record.candidateDatabaseOid)||record.originalDatabaseOid===record.candidateDatabaseOid||typeof record.systemIdentifier!=='string'||!/^[1-9][0-9]{0,19}$/.test(record.systemIdentifier)||!hex(record.installationDigest)||! /^[A-F0-9]{64}:[A-F0-9]{64}$/.test(record.maintenanceDigest||'')||! /^[A-F0-9]{64}$/.test(record.configDigest||'')||record.connectionsDisabled!==true||record.originalPreserved!==true||record.operationalRecoveryAuthorized!==false||record.startupAllowed!==false||record.continuousExclusionVerified!==false||Object.keys(record.evidenceDigests||{}).length!==members.length||!members.every(n=>hex(record.evidenceDigests[n])))throw Error('Invalid prepared cloud handoff.');
 return true;
}
export async function prepareWindowsCloudRecoveryHold({state,recoveryId,signal,assertProtected,confirmation}={}){
 if(process.platform!=='win32'||!isAbsolute(state||'')||resolve(state).toLowerCase()!==state.toLowerCase()||!process.env.LOCALAPPDATA||state.toLowerCase()!==join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor').toLowerCase()||!signal||typeof assertProtected!=='function'||confirmation!=='PREPARE VERIFIED CLOUD ACTIVATION HOLD')throw Error('Protected Windows cloud recovery hold required.');
 windowsCloudCandidateNames(recoveryId);
 const control=join(state,'desktop-control'),parent=join(state,'cloud-recovery-rollback'),folder=join(parent,recoveryId);
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Cloud recovery protection lost.');signal.throwIfAborted();};
 await check();
 for(const p of [state,control,parent,folder]){
  const st=await lstat(p);
  if(!st.isDirectory()||st.isSymbolicLink()||(await realpath(p)).toLowerCase()!==p.toLowerCase())throw Error('Invalid cloud recovery hold location.');
 }
 const path=join(folder,'cloud-candidate-handoff.json'),raw=readBoundFile(path,65536),record=JSON.parse(raw.toString('utf8'));
 validatePreparedCloudHandoff(record,recoveryId);
 for(const name of members)if(hash(readBoundFile(join(folder,name),65536))!==record.evidenceDigests[name])throw Error('Prepared recovery evidence changed.');
 const originalBinding=readBoundFile(join(control,'database-binding.json'),65536),originalRegistration=readBoundFile(join(state,'runtime-registration.json'),65536);
 if(hash(originalBinding)!==record.evidenceDigests['cloud-original-database-binding.json']||hash(originalRegistration)!==record.evidenceDigests['cloud-original-runtime-registration.json']||hash(readBoundFile(join(state,'installation-identity.json'),65536))!==record.installationDigest)throw Error('Original registration changed.');
 const maintenance=hash(readBoundFile(join(control,'maintenance.json'),8192)).toUpperCase()+':'+hash(readBoundFile(join(control,'maintenance-shutdown.json'),8192)).toUpperCase();
 if(maintenance!==record.maintenanceDigest||hash(readBoundFile(join(state,'runtime','.env.local'),65536)).toUpperCase()!==record.configDigest)throw Error('Recovery maintenance binding changed.');
 await check();
 if(!readBoundFile(path,65536).equals(raw))throw Error('Prepared handoff changed.');
 const hold={schema:1,kind:'windows-cloud-recovery-pending',phase:'prepared',recoveryId,handoffDigest:hash(raw),maintenanceDigest:record.maintenanceDigest,configDigest:record.configDigest,originalDatabaseOid:record.originalDatabaseOid,candidateDatabaseOid:record.candidateDatabaseOid,systemIdentifier:record.systemIdentifier,operationalRecoveryAuthorized:false,startupAllowed:false};
 const file=await open(join(control,'cloud-recovery-pending.json'),'wx',0o600);
 try{await file.writeFile(JSON.stringify(hold)+'\n');await file.sync();}finally{await file.close();}
 await check();return Object.freeze(hold);
}
