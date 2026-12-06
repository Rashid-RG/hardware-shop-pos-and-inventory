// Final activation preparation. Does not remove startup blockers or start POS.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import pg from 'pg';
import dotenv from 'dotenv';
import {capturePendingWriterRestart} from './writer-loss-closure.mjs';
import {captureWriterRecoveryStartupEvidence,assertRetainedRecoveryPreflight} from './writer-loss-protected-startup.mjs';
import {backupInventory,sameBackupInventory} from './writer-loss-authenticated-handoff.mjs';
import {supportBackupInventoryDigest} from './writer-loss-support-approval.mjs';
import {matchingReleaseReview} from './writer-loss-closure-binding.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertRecoveryDatabaseIdle} from './recovery-activity-check.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,compareRecoveryCatalog,fingerprintRecoveryUploads,compareRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {processDefinitelyAbsent} from './installed-process-recovery.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {authorizeRecoveryColdStart} from './writer-loss-cold-start.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false};
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function read(p){
 const st=fs.lstatSync(p);
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||!st.isFile()||st.size<1||st.size>65536)throw Error('Invalid activation evidence.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  const raw=fs.readFileSync(fd);
  if(raw.length!==st.size||!stable(st,fs.fstatSync(fd))||!stable(st,fs.lstatSync(p)))throw Error('Activation evidence changed.');
  return {raw,digest:hash(raw),record:JSON.parse(raw.toString('utf8'))};
 }finally{fs.closeSync(fd);}
}
function retain(p,record){
 const raw=Buffer.from(JSON.stringify(record)+'\n'),fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 if(process.platform!=='win32'){const d=fs.openSync(path.dirname(p),'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}}
 if(!read(p).raw.equals(raw))throw Error('Activation preparation not retained.');
}
export function reviewedTableDigest(tables){
 const entries=Object.entries(tables??{}).sort(([a],[b])=>a<b?-1:a>b?1:0);
 if(!entries.length||entries.some(([name,t])=>!name||!Number.isSafeInteger(t?.rows)||t.rows<0||!hex(t.sha256)))throw Error('Full table fingerprints required.');
 return hash(JSON.stringify(entries));
}
export function matchesReviewedSnapshot(review,authorization,tables,inventory){
 try{
  const b=authorization.binding;
  return review.schema===1&&review.state===(b.reviewMode==='signed-support'?'protected-support-review-observed':'protected-review-observed')&&review.incidentDigest===b.incidentDigest&&review.reviewDigest===b.reviewDigest&&review.evidenceDigest===b.reconciliationDigest&&review.release?.digest===b.releaseDigest&&review.release.serverDigest===authorization.serverDigest&&review.release.version===authorization.version&&review.fullPublicTablesMatched===true&&review.ownershipObservedBeforeAndAfter===true&&review.otherSessionsObserved===0&&review.preparedTransactionsObserved===0&&review.sectionStatusesMatched===true&&review.startupAllowed===false&&review.recoveryAllowed===false&&review.tableCount===Object.keys(tables).length&&review.tableSetDigest===reviewedTableDigest(tables)&&sameBackupInventory(review.backupInventory,inventory)&&supportBackupInventoryDigest(inventory)===b.finalBackupDigest;
 }catch{return false;}
}
export async function prepareWriterOperationalActivation({loc,native,authorization,preflight}={}){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 if(authorization?.state!=='restart-authorized'||preflight?.state!=='protected-startup-preflight-verified'||!hex(preflight.attemptDigest)||!Number.isSafeInteger(preflight.pid)||preflight.pid<1||await native.assertMutex()!==true||await native.assertRecoveryStopped(authorization)!==true||await native.assertNativeService()!==true)throw Error('Bound stopped preflight required.');
 const pending=capturePendingWriterRestart(loc.runtime,authorization.incidentDigest,authorization.authorizationDigest),r=pending.record,ref=r.protectedReview;
 if(!ref||!/^protected-review-[a-f0-9-]{36}\.json$/.test(ref.name??'')||!hex(ref.digest))throw Error('Retained protected review required.');
 const reviewPath=path.join(loc.runtime,'writer-loss-evidence',authorization.incidentDigest,ref.name),saved=read(reviewPath),review=saved.record;
 if(saved.digest!==ref.digest||typeof review.backup!=='string'||!/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(review.backup)||!hex(review.backupInventory?.[review.backup]))throw Error('Invalid reviewed backup.');
 const receiptPath=path.join(pending.folder,'startup-preflight-'+preflight.attemptDigest+'.json'),receipt=read(receiptPath),p=receipt.record;
 const spawn=read(path.join(pending.folder,'startup-spawn-'+preflight.attemptDigest+'.json'));
 if(p.kind!=='writer-loss-startup-preflight'||p.incidentDigest!==authorization.incidentDigest||p.authorizationDigest!==authorization.authorizationDigest||p.attemptDigest!==preflight.attemptDigest||p.spawnDigest!==spawn.digest||p.pid!==preflight.pid||spawn.record.pid!==p.pid||spawn.record.attemptDigest!==p.attemptDigest||spawn.record.authorizationDigest!==p.authorizationDigest||p.releaseDigest!==r.binding.releaseDigest||p.privatePreflightVerified!==true||p.processExited!==true||p.writerReclaimed!==true||p.businessTrafficAllowed!==false||p.operationalReady!==false)throw Error('Stopped preflight receipt differs.');
 const assertPreflight=()=>assertRetainedRecoveryPreflight(loc,pending.folder,{authorization:r,authorizationDigest:authorization.authorizationDigest,pendingDigest:pending.pendingDigest,attemptDigest:preflight.attemptDigest,preflightDigest:receipt.digest});
 if(assertPreflight().pid!==preflight.pid)throw Error('Retained preflight process differs.');
 const evidence=captureWriterRecoveryStartupEvidence(loc,{incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,attemptDigest:preflight.attemptDigest,project:r.project,runtime:loc.runtime,version:r.version,serverDigest:r.serverDigest});
 const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
 if(Object.keys(database.expected).some(k=>database.expected[k]!==r.binding.database[k])||await database.verifyDatabase()!==true)throw Error('Native database differs.');
 const release=await native.reviewNativeRelease(r.project,r.version,'previous');
 if(!matchingReleaseReview(release,release,r.project,r.version)||release.digest!==r.binding.releaseDigest||release.serverDigest!==r.serverDigest)throw Error('Verified release differs.');
 const backup={archive:review.backup,archiveSha256:review.backupInventory[review.backup]};
 const client=database.createClient();
 return withMaintenanceSession(client,database.expected.database,async session=>{
  const verify=async()=>{
   await session.assertActive();
   if(await native.assertMutex()!==true||await native.assertRecoveryStopped(authorization)!==true||await database.assertConfiguration()!==true||!processDefinitelyAbsent(p.pid)||!matchingReleaseReview(release,await native.reviewNativeRelease(r.project,r.version,'previous'),r.project,r.version))throw Error('Activation context changed.');
   pending.assertCurrent();evidence.assertCurrent();assertPreflight();
   if(read(reviewPath).digest!==saved.digest||read(receiptPath).digest!==receipt.digest||read(path.join(pending.folder,'startup-spawn-'+p.attemptDigest+'.json')).digest!==spawn.digest)throw Error('Activation evidence changed.');
   const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
   if(q.rows.length!==1||Object.keys(database.expected).some(k=>q.rows[0][k]!==database.expected[k]))throw Error('Activation database differs.');
   await session.assertActive();
  };
  await verify();
  return withMaintenanceTableFence(client,session,async fence=>{
   await verifyBackup(path.join(loc.runtime,'backups',backup.archive),{signal:fence.signal});
   const inventory=await backupInventory(loc.runtime,backup),tables=await fingerprintPublicTables(client);
   if(!matchesReviewedSnapshot(review,r,tables,inventory))throw Error('Reviewed data or backup changed after protected startup.');
   const catalog=await fingerprintRecoveryCatalog(client,{schema:2});
   const uploadOptions={signal:fence.signal,assertActive:()=>fence.assertActive()};
   const uploads=await fingerprintRecoveryUploads(path.join(loc.runtime,'uploads'),uploadOptions);
   await verify();await fence.assertActive();
   await assertRecoveryDatabaseIdle(client);
   if(!matchesReviewedSnapshot(review,r,await fingerprintPublicTables(client),await backupInventory(loc.runtime,backup)))throw Error('Final reviewed state changed.');
   if(compareRecoveryCatalog(catalog,await fingerprintRecoveryCatalog(client,{schema:catalog.schema}))!=='matched')throw Error('Pre-initialization catalog changed.');
   if(compareRecoveryUploads(uploads,await fingerprintRecoveryUploads(path.join(loc.runtime,'uploads'),uploadOptions))!=='matched')throw Error('Pre-initialization uploads changed.');
   const record={schema:1,kind:'writer-loss-operational-activation-prepared',incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,pendingDigest:pending.pendingDigest,reviewDigest:saved.digest,preflightDigest:receipt.digest,attemptDigest:p.attemptDigest,release:{project:r.project,version:r.version,digest:r.binding.releaseDigest,serverDigest:r.serverDigest},database:r.binding.database,tableSetDigest:review.tableSetDigest,tableCount:review.tableCount,recoveryCatalog:catalog,recoveryUploads:uploads,backupInventoryDigest:r.binding.finalBackupDigest,childExited:true,writerReclaimed:true,recordedAt:new Date().toISOString(),...blocked};
   await verify();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
   retain(path.join(pending.folder,'operational-activation-prepared.json'),record);
   await fence.assertActive();pending.assertCurrent();
   const cold=await authorizeRecoveryColdStart(loc,pending,authorization,record,{signal:fence.signal,assertActive:async()=>{await fence.assertActive();return true;}},async()=>{await verify();await fence.assertActive();await assertRecoveryDatabaseIdle(client);return true;});
   return {...record,...cold,state:'operational-cold-start-authorized'};
  });
 });
}
