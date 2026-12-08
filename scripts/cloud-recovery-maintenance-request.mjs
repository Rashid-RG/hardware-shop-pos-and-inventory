// Durable non-authorizing handoff from the running POS to native maintenance.
import {createHash,randomUUID} from 'node:crypto';
import {lstat,realpath,mkdir,open} from 'node:fs/promises';
import {join} from 'node:path';
import {readCloudDrillReceipt,recoveryHandoffEvidenceBlockers} from './cloud-recovery-preflight.mjs';
import {readBoundFile} from './windows-final-backup-binding.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const lifetime=24*60*60*1000;
export function recoveryHandoffIdentity(row){
 if(row?.database!=='hardware_pos_ars'||typeof row.system_identifier!=='string'||!/^[1-9][0-9]{0,19}$/.test(row.system_identifier)||typeof row.database_oid!=='string'||!/^[1-9][0-9]{0,9}$/.test(row.database_oid))throw Error('Registered recovery target required.');
 return {database:row.database,systemIdentifier:row.system_identifier,databaseOid:row.database_oid};
}
async function folder(root,create=false){
 const canonical=await realpath(root),dir=join(canonical,'cloud-recovery-handoffs');
 if(create)await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const s=await lstat(dir);
 if(!s.isDirectory()||s.isSymbolicLink()||!same(await realpath(dir),dir))throw Error('Invalid recovery handoff directory.');
 return dir;
}
function validate(record,id,now){
 if(record?.schema!==1||record.kind!=='windows-cloud-maintenance-request'||record.requestId!==id||!uuid(id)||!uuid(record.copyId)||!uuid(record.drillId)||typeof record.stem!=='string'||!/^ars-[a-z0-9_-]{1,140}-with-uploads$/i.test(record.stem)||!hex(record.drillDigest)||!Number.isSafeInteger(record.createdAt)||!Number.isSafeInteger(record.expiresAt)||record.expiresAt!==record.createdAt+lifetime||record.createdAt>now||record.expiresAt<=now||record.operationalRecoveryAuthorized!==false||record.startupAllowed!==false||record.shutdownAuthorized!==false)throw Error('Invalid or expired recovery handoff.');
 recoveryHandoffIdentity({database:record.database?.database,system_identifier:record.database?.systemIdentifier,database_oid:record.database?.databaseOid});
 return record;
}
async function evidence(root,stem,copyId,drillId){
 const path=join(await realpath(root),'cloud-recovery-drills',drillId+'.json');
 const before=readBoundFile(path,65536);
 const receipt=await readCloudDrillReceipt(root,stem,copyId,drillId);
 if(recoveryHandoffEvidenceBlockers(receipt).length||!readBoundFile(path,65536).equals(before))throw Error('Complete matching isolated recovery evidence required.');
 return digest(before);
}
export async function retainCloudMaintenanceRequest({backupRoot,stem,copyId,drillId,readIdentity,assertCurrent}){
 if(!uuid(copyId)||!uuid(drillId)||typeof assertCurrent!=='function'||typeof readIdentity!=='function'||await assertCurrent()!==true)throw Error('Authenticated recovery request required.');
 const database=recoveryHandoffIdentity(await readIdentity()),drillDigest=await evidence(backupRoot,stem,copyId,drillId);
 const createdAt=Date.now(),requestId=randomUUID(),record={schema:1,kind:'windows-cloud-maintenance-request',requestId,stem,copyId,drillId,drillDigest,database,createdAt,expiresAt:createdAt+lifetime,shutdownAuthorized:false,startupAllowed:false,operationalRecoveryAuthorized:false};
 validate(record,requestId,createdAt);
 const dir=await folder(backupRoot,true);
 if(await assertCurrent()!==true||JSON.stringify(recoveryHandoffIdentity(await readIdentity()))!==JSON.stringify(database)||await assertCurrent()!==true)throw Error('Recovery target changed.');
 const raw=Buffer.from(JSON.stringify(record)+'\n'),file=await open(join(dir,requestId+'.json'),'wx',0o600);
 try{await file.writeFile(raw);await file.sync();}finally{await file.close();}
 if(!readBoundFile(join(dir,requestId+'.json'),65536).equals(raw)||await assertCurrent()!==true)throw Error('Recovery request publication unconfirmed.');
 return record;
}
export async function readCloudMaintenanceRequest(backupRoot,requestId,expectedDatabase){
 if(!uuid(requestId))throw Error('Invalid recovery request identifier.');
 const path=join(await folder(backupRoot),requestId+'.json'),raw=readBoundFile(path,65536);
 const record=validate(JSON.parse(raw.toString('utf8')),requestId,Date.now());
 if(JSON.stringify(record.database)!==JSON.stringify(expectedDatabase)||await evidence(backupRoot,record.stem,record.copyId,record.drillId)!==record.drillDigest||!readBoundFile(path,65536).equals(raw))throw Error('Recovery request or registered target changed.');
 validate(record,requestId,Date.now());return Object.freeze({...record,requestDigest:digest(raw)});
}

// Claim only after native shutdown and the maintenance fence are verified.
// A crash retains the claim and evidence; never silently stage a second
// candidate with the same request.
export async function claimCloudMaintenanceRequest(backupRoot,request,recoveryId,assertProtected){
 if(!uuid(recoveryId)||!uuid(request?.requestId)||typeof assertProtected!=='function')throw Error('Protected recovery claim required.');
 await assertProtected();
 const current=await readCloudMaintenanceRequest(backupRoot,request.requestId,request.database);
 if(current.requestDigest!==request.requestDigest)throw Error('Recovery request changed.');
 const dir=await folder(backupRoot),target=join(dir,request.requestId+'.claimed.json');
 const file=await open(target,'wx',0o600);
 try{await file.writeFile(JSON.stringify({schema:1,kind:'windows-cloud-maintenance-claim',requestId:request.requestId,requestDigest:request.requestDigest,recoveryId,operationalRecoveryAuthorized:false})+'\n');await file.sync();}finally{await file.close();}
 await assertProtected();
 return true;
}

// Read-only native preflight. A claimed request must be reviewed through
// interruption recovery, never automatically staged again.
export async function inspectUnclaimedCloudMaintenanceRequest(backupRoot,requestId,expectedDatabase){
 const request=await readCloudMaintenanceRequest(backupRoot,requestId,expectedDatabase);
 const dir=await folder(backupRoot);
 try{
  await lstat(join(dir,requestId+'.claimed.json'));
  throw Error('Recovery request already claimed; review retained evidence.');
 }catch(error){if(error.code!=='ENOENT')throw error;}
 const current=await readCloudMaintenanceRequest(backupRoot,requestId,expectedDatabase);
 if(current.requestDigest!==request.requestDigest)throw Error('Recovery request changed during native review.');
 return Object.freeze({requestId:current.requestId,stem:current.stem,copyId:current.copyId,drillId:current.drillId,requestDigest:current.requestDigest,expiresAt:current.expiresAt,shutdownAuthorized:false,startupAllowed:false,operationalRecoveryAuthorized:false});
}
