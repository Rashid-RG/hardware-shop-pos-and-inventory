import {reviewSectionMatches} from './writer-loss-credit-review.mjs';
// Protected observation of a retained review. Never clears maintenance or starts POS.
import {open,lstat,realpath} from 'node:fs/promises';
import {resolve,isAbsolute,join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeClosureBinding,matchingReleaseReview} from './writer-loss-closure-binding.mjs';
import {closeWriterLossIncident,inspectWriterLossClosure,authorizeWriterLossRestart} from './writer-loss-closure.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
import {createHash,randomUUID} from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import {localConnectionConfig} from './writer-loss-offline-diagnostics.mjs';
import {revalidateAuthenticatedReview,verifyRecoveryCredentials} from './writer-loss-authenticated-review.mjs';
import {verifyBoundSupportReview,retainSupportApproval,retainSupportClosureReview} from './writer-loss-support-review.mjs';
import {inspectRecoveryReconciliation} from './writer-loss-reconciliation-summary.mjs';
import {inspectReconciliationEvidence} from './writer-loss-reconciliation-evidence.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertRecoveryDatabaseIdle} from './recovery-activity-check.mjs';
import {fingerprintPublicTables,assertFingerprintMatch} from './uninstall-table-fingerprints.mjs';
import {restoreForFullComparison,compareRestoredTables} from './writer-loss-full-compare.mjs';
import {verifyIncidentBackup} from './writer-loss-backup.mjs';
import {verifyWriterLossArtifacts,operatorFindingsBlocked,verifyFollowupRecord} from './writer-loss-artifacts.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {validDrain} from './writer-loss-final-backup.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,continuousExclusionVerified:false,independenceVerified:false};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const keys=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
export function matchesProtectedObservation(review,evidence,current,{support=false,followup=false}={}){
 if(followup&&(support||review?.observationOnly!==true||review.startupAllowed!==false))return false;
 return review?.state===(followup?'followup-rechecked':support?'support-review-matched':'credential-bound-review-matched')&&hex(review.reviewDigest)&&review.recoveryAllowed===false&&evidence?.state==='evidence-matched'&&hex(evidence.evidenceDigest)&&evidence.allSectionsAvailable===true&&current?.consistentAcrossSections===true&&current.allSectionsAvailable===true&&current.recoveryAllowed===false&&keys.every(k=>reviewSectionMatches(evidence.sections,current.sections,k));
}
async function readConfig(root){
 const path=join(root,'.env.local'),s=await lstat(path),actual=await realpath(path);
 if(!s.isFile()||s.size<1||s.size>65536||(process.platform==='win32'?actual.toLowerCase()!==path.toLowerCase():actual!==path))throw Error('Invalid configuration.');
 const f=await open(path,'r');
 try{
  const a=await f.stat(),buf=Buffer.alloc(s.size+1);
  if(a.dev!==s.dev||a.ino!==s.ino||a.size!==s.size)throw Error('Configuration changed.');
  const {bytesRead}=await f.read(buf,0,buf.length,0),z=await f.stat();
  const last=await lstat(path);
  if(bytesRead!==s.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>z[k]!==s[k]||last[k]!==s[k])||!last.isFile()||!samePath(await realpath(path),path))throw Error('Configuration changed.');
  const raw=buf.subarray(0,bytesRead);
  return {digest:createHash('sha256').update(raw).digest('hex'),options:localConnectionConfig(dotenv.parse(raw).DATABASE_URL)};
 }finally{await f.close();}
}
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function evidenceFile(path,limit=65536){
 const s=await lstat(path);
 if(!s.isFile()||s.size<1||s.size>limit||!samePath(await realpath(path),path))throw Error('Invalid retained evidence.');
 const f=await open(path,'r');
 try{
  const raw=await f.readFile(),after=await f.stat(),last=await lstat(path);
  if(raw.length!==s.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>s[k]!==after[k]||s[k]!==last[k]))throw Error('Retained evidence changed.');
  return {raw,digest:createHash('sha256').update(raw).digest('hex'),record:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};
 }finally{await f.close();}
}
export async function backupInventory(root,backup){
 const stem=backup.archive.slice(0,-5);
 const names=[backup.archive,backup.archive+'.sha256',stem+'-uploads.zip',stem+'-uploads.zip.sha256',...(backup.archive.includes('-v2-')?[stem+'.manifest.json',stem+'.manifest.json.sha256']:[])];
 const result={};
 for(const n of names){
  const p=join(root,'backups',n),s=await lstat(p);
  if(!s.isFile()||!samePath(await realpath(p),p))throw Error('Linked backup member.');
  const f=await open(p,'r');
  try{
   const h=createHash('sha256');let length=0;
   for await(const chunk of f.createReadStream({autoClose:false})){h.update(chunk);length+=chunk.length;}
   const after=await f.stat(),last=await lstat(p);
   if(length!==s.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>s[k]!==after[k]||s[k]!==last[k]))throw Error('Backup member changed.');
   result[n]=h.digest('hex');
  }finally{await f.close();}
 }
 if(result[backup.archive]!==backup.archiveSha256)throw Error('Archive digest mismatch.');
 return result;
}
export function sameBackupInventory(before,after){
 return !!before&&!!after&&Object.keys(before).length>0&&Object.keys(before).length===Object.keys(after).length&&Object.keys(before).every(k=>hex(before[k])&&before[k]===after[k]);
}
export async function observeAuthenticatedHandoff(runtimeRoot,expected,operator,reviewer,confirmation,native,followupInput){
 const followup=confirmation==='OBSERVE FINDING FOLLOWUP';
 if(followup&&(process.platform!=='win32'||!followupInput))throw Error('Windows follow-up required.');
 const supportClosing=confirmation==='CLOSE SIGNED SUPPORT INCIDENT',closing=confirmation==='CLOSE VERIFIED WRITER INCIDENT'||supportClosing,support=confirmation==='OBSERVE SUPPORT RECOVERY'||supportClosing;
 if(!followup&&!closing&&!support&&confirmation!=='OBSERVE PROTECTED RECOVERY')throw Error('Explicit confirmation required.');
 if(closing&&!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 try{
  if(typeof runtimeRoot!=='string'||!isAbsolute(runtimeRoot)||expected?.database!=='hardware_pos_ars'||! /^[0-9]{1,20}$/.test(expected?.systemIdentifier??'')||! /^[0-9]{1,10}$/.test(expected?.databaseOid??''))throw Error('Trusted installed identity required.');
  const root=resolve(runtimeRoot),loc=installedStartupLocations();
  if(!samePath(root,loc.runtime)||!samePath(await realpath(root),root)||!(await lstat(root)).isDirectory())throw Error('Registered permanent runtime required.');
  const bindingPath=join(loc.control,'database-binding.json'),binding=await evidenceFile(bindingPath);
  const registered=validateInstalledDatabaseBinding(loc.platform,binding.record);
  const dbKeys=['database','systemIdentifier','databaseOid'];
  if(dbKeys.some(k=>registered[k]!==expected[k]))throw Error('Registered database mismatch.');
  const config=await readConfig(root);
  if(config.options.database!==expected.database)throw Error('Configuration mismatch.');
  const incident=await inspectWriterLoss(root),drainPath=join(root,'.ars-writer-drain.json'),drain=await evidenceFile(drainPath);
  if(!validDrain(drain.record,incident))throw Error('Protected session drain required.');
  const checkNative=async()=>{if(!native||await native.assertMutex()!==true||await native.assertIncidentStopped(incident)!==true||await native.assertMutex()!==true)throw Error('Native stopped-session protection unavailable.');};
  await checkNative();
  const project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
  const version=(await evidenceFile(join(project,'package.json'))).record.version;
  if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))throw Error('Installed release version unavailable.');
  const reviewRelease=async()=>{
   await checkNative();
   if(await native.assertNativeService()!==true)throw Error('Native launcher or service unavailable.');
   const observed=await native.reviewNativeRelease(project,version,'previous');
   await checkNative();
   return observed;
  };
  const release=await reviewRelease();
  if(!matchingReleaseReview(release,release,project,version))throw Error('Installed release provenance unavailable.');
  const backup=await verifyIncidentBackup(root);
  if(backup.state!=='archive-integrity-matched'||backup.incidentDigest!==incident.incidentDigest||!backup.uploadsIncluded)throw Error('Full incident backup required.');
  const inventory=await backupInventory(root,backup);
  const evidence=await inspectReconciliationEvidence(root);
  const scope=followup?{incidentDigest:incident.incidentDigest,evidenceDigest:evidence.evidenceDigest,topics:followupInput.topics}:null;
  if(followup&&(scope.incidentDigest!==followupInput.incidentDigest||scope.evidenceDigest!==followupInput.evidenceDigest||
     evidence.allSectionsAvailable!==true||!keys.every(k=>['selected-checks-match','estimate-review'].includes(evidence.sections?.[k]))))throw Error('Follow-up evidence changed.');
  const checkFindings=async()=>{
   const artifacts=await verifyWriterLossArtifacts(root);
   if(artifacts.state!=='artifact-integrity-matched'||(followup
     ? !artifacts.unresolvedFindings?.length||JSON.stringify(artifacts.unresolvedFindings)!==JSON.stringify(scope.topics)
     : operatorFindingsBlocked(artifacts)))throw Error('Operator review unresolved.');
  };
  await checkFindings();
  const recheck=async()=>verifyFollowupRecord(root,scope,await verifyRecoveryCredentials(root,expected,operator,reviewer),followupInput.reference);
  const reviewNow=()=>followup?recheck():support?verifyBoundSupportReview(root,{incident,evidence,backup,inventory,release,expected},operator,reviewer):revalidateAuthenticatedReview(root,expected,operator,reviewer);
  const review=await reviewNow();
  if(review.state!==(followup?'followup-rechecked':support?'support-review-matched':'credential-bound-review-matched')||evidence.state!=='evidence-matched')throw Error('Retained approval required.');
  // Restore the exact reviewed archive into a disposable database before
  // holding the live fence. No authority is inferred from that report alone.
  const restored=await restoreForFullComparison(root,backup);
  const client=new pg.Client({...config.options,query_timeout:60000,options:'-c statement_timeout=60000'});
  return await withMaintenanceSession(client,expected.database,async session=>{
   const verify=async()=>{
    await checkNative();await session.assertActive();
    const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
    if(q.rows.length!==1||dbKeys.some(k=>q.rows[0][k]!==expected[k])||session.owner.databaseOid!==expected.databaseOid)throw Error('Cluster identity changed.');
    if((await inspectWriterLoss(root)).incidentDigest!==incident.incidentDigest||(await evidenceFile(drainPath)).digest!==drain.digest||(await evidenceFile(bindingPath)).digest!==binding.digest||(await readConfig(root)).digest!==config.digest)throw Error('Recovery context changed.');
    await checkFindings();
    const currentBackup=await verifyIncidentBackup(root);
    if(currentBackup.state!=='archive-integrity-matched'||currentBackup.incidentDigest!==incident.incidentDigest||currentBackup.archive!==backup.archive||currentBackup.archiveSha256!==backup.archiveSha256||!currentBackup.uploadsIncluded||!sameBackupInventory(inventory,await backupInventory(root,backup)))throw Error('Reviewed backup changed.');
    await session.assertActive();
   };
   await verify();
   return withMaintenanceTableFence(client,session,async fence=>{
    // The exclusive advisory locks and SHARE table locks remain on this
    // dedicated session while the independent read-only checks run.
    const tables=await fingerprintPublicTables(client);
    const comparison=compareRestoredTables(tables,restored.tableFingerprints,restored,backup);
    await fence.assertActive();
    const observer=new pg.Client(config.options);
    observer.on('error',()=>{});
    let current;
    try{await observer.connect();current=await inspectRecoveryReconciliation(observer,expected);}
    finally{await observer.end();}
    const finalReview=await reviewNow();
    const finalEvidence=await inspectReconciliationEvidence(root);
    if(finalReview.reviewDigest!==review.reviewDigest||finalEvidence.evidenceDigest!==evidence.evidenceDigest||!matchesProtectedObservation(finalReview,finalEvidence,current,{support,followup}))throw Error('Independent review or reconciliation changed.');
    await verify();await fence.assertActive();
    assertFingerprintMatch(tables,await fingerprintPublicTables(client));
    await client.query('SELECT pg_stat_clear_snapshot()');
    const activity=await client.query("SELECT (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AS others,(SELECT count(*)::int FROM pg_prepared_xacts WHERE database=current_database()) AS prepared,(SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible");
    if(activity.rows.length!==1||activity.rows[0].others!==0||activity.rows[0].prepared!==0||activity.rows[0].visible!==true)throw Error('Database activity requires review.');
    if(!matchingReleaseReview(release,await reviewRelease(),project,version))throw Error('Installed release changed.');
    await verify();await fence.assertActive();
    const supportContext={incident,evidence,backup,inventory,release,expected};
    const closureReview=supportClosing?await retainSupportClosureReview(root,supportContext,operator,reviewer,async()=>{await verify();await fence.assertActive();return true;}):review;
    const closureBinding=followup||(support&&!supportClosing)?null:makeClosureBinding({incident,review:closureReview,evidence,backup,inventory,release,expected});
    // Credential checks use a separate read-only connection. Observe settled
    // activity again after those checks and release verification, not before.
    await assertRecoveryDatabaseIdle(client);await fence.assertActive();
    const result={schema:1,closureBinding,release:{version:release.version,digest:release.digest,serverDigest:release.serverDigest,provenance:release.provenance},state:followup?'protected-followup-observed':support?'protected-support-review-observed':'protected-review-observed',incidentDigest:incident.incidentDigest,reviewDigest:closureReview.reviewDigest,evidenceDigest:evidence.evidenceDigest,backup:backup.archive,backupInventory:inventory,tableCount:comparison.tableCount,tableSetDigest:createHash('sha256').update(JSON.stringify(Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex'),fullPublicTablesMatched:true,ownershipObservedBeforeAndAfter:true,otherSessionsObserved:0,preparedTransactionsObserved:0,sectionStatusesMatched:true,locksReleasedOnExit:true,recordedAt:new Date().toISOString(),...blocked};
    const folder=join(root,'writer-loss-evidence',incident.incidentDigest);
    if(!(await lstat(folder)).isDirectory()||!samePath(await realpath(folder),folder))throw Error('Invalid recovery evidence directory.');
    if(followup){
     if((await recheck()).reviewDigest!==review.reviewDigest||(await inspectReconciliationEvidence(root)).evidenceDigest!==evidence.evidenceDigest)throw Error('Follow-up changed.');
     await verify();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
    }
    const target=join(folder,followup?'protected-followup-'+review.reviewDigest+'.json':'protected-review-'+randomUUID()+'.json');
    const fd=await open(target,'wx',0o600);
    try{await fd.writeFile(JSON.stringify(result)+'\n');await fd.sync();}finally{await fd.close();}
    if(process.platform!=='win32'){const d=await open(folder,'r');try{await d.sync();}finally{await d.close();}}
    await checkNative();await fence.assertActive();
    if(followup)return {...result,observationRetained:true,nativeMutexObserved:true,releaseVerified:true,closureBindingPrepared:false};
    if(support&&!supportClosing){
     const fresh=await reviewNow();
     if(fresh.reviewDigest!==review.reviewDigest||(await inspectReconciliationEvidence(root)).evidenceDigest!==evidence.evidenceDigest)throw Error('Support review changed.');
     await verify();await fence.assertActive();
     await retainSupportApproval(root,incident,reviewer,fresh);
     await checkNative();await fence.assertActive();
     return {...result,supportApprovalRetained:true,observationRetained:true,nativeMutexObserved:true,releaseVerified:true,closureBindingPrepared:false};
    }
    if(closing){
     // Recheck all mutable inputs before archiving. The closure helper owns
     // the exact root-record inventory once this callback returns.
     const proof=await evidenceFile(target);
     const scope=Object.freeze({owner:session.owner,signal:session.signal,assertActive:async()=>{await fence.assertActive();return true;}});
     const assertClosure=async(_binding,_scope,phase)=>{
      await checkNative();await scope.assertActive();
      if((await evidenceFile(bindingPath)).digest!==binding.digest||(await readConfig(root)).digest!==config.digest||(await evidenceFile(target)).digest!==proof.digest||!sameBackupInventory(inventory,await backupInventory(root,backup)))throw Error('Closure context changed.');
      const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
      if(q.rows.length!==1||dbKeys.some(k=>q.rows[0][k]!==expected[k]))throw Error('Closure database identity changed.');
      if(phase==='before-archive'){
       await verify();
       const fresh=await reviewNow();
       if(fresh.state!==(support?'support-review-matched':'credential-bound-review-matched')||fresh.reviewDigest!==review.reviewDigest||(await inspectReconciliationEvidence(root)).evidenceDigest!==evidence.evidenceDigest)throw Error('Closure approval changed.');
      }
      if(phase==='before-removal'){
       const fresh=await reviewNow();
       if(fresh.state!==(support?'support-review-matched':'credential-bound-review-matched')||fresh.reviewDigest!==review.reviewDigest||(await inspectReconciliationEvidence(root)).evidenceDigest!==evidence.evidenceDigest)throw Error('Independent approval expired or changed before closure.');
       if(supportClosing&&(await evidenceFile(join(root,'.ars-support-review.json'))).digest!==closureReview.reviewDigest)throw Error('Signed approval record changed.');
      }
      if(phase==='before-removal'||phase==='after-removal'){
       if(!matchingReleaseReview(release,await reviewRelease(),project,version))throw Error('Closure release changed.');
       assertFingerprintMatch(tables,await fingerprintPublicTables(client));
       await assertRecoveryDatabaseIdle(client);
      }
      await scope.assertActive();return true;
     };
     const closed=await closeWriterLossIncident(root,closureBinding,scope,assertClosure,'CLOSE VERIFIED WRITER INCIDENT');
     const status=inspectWriterLossClosure(root);
     if(closed.startupHoldRetained!==true||status.state!=='closure-archive-matched'||status.incidentDigest!==incident.incidentDigest)throw Error('Protected closure incomplete.');
     await checkNative();await fence.assertActive();
     const restart=await authorizeWriterLossRestart(root,closureBinding,release,incident.pid,scope,()=>assertClosure(closureBinding,scope,'after-removal'),loc,'AUTHORIZE VERIFIED INCIDENT RESTART',{name:basename(target),digest:proof.digest});
     return {...closed,...restart,startupHoldRetained:false,tableCount:comparison.tableCount,reviewDigest:closureReview.reviewDigest,evidenceDigest:evidence.evidenceDigest,archiveIntegrityObserved:true,...blocked};
    }
    return {...result,observationRetained:true,nativeMutexObserved:true,releaseVerified:true,closureBindingPrepared:true};
   });
  });
 }catch{return {state:'protected-review-unavailable',...blocked};}
}
