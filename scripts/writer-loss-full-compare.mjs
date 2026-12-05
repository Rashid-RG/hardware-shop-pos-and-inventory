// Internal read-only business-data comparison under the maintenance table fence.
// No marker clearance, restore of live data, or startup permission.
import {open,lstat,realpath} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {fingerprintPublicTables,assertFingerprintMatch} from './uninstall-table-fingerprints.mjs';
import {localConnectionConfig} from './writer-loss-offline-diagnostics.mjs';
import {verifyIncidentBackup} from './writer-loss-backup.mjs';
import {runWindowsIsolatedRestore} from './writer-loss-windows-restore.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,liveRestorePerformed:false};
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const hash=b=>createHash('sha256').update(b).digest('hex');
export function compareRestoredTables(live,restored,report,backup){
 if(report?.restoreTestPassed!==true||report.liveRestoreApproved!==false||report.isolation!=='separate-postgres-instance'||report.liveVolumeMounted!==false||report.publishedPort!==false||report.uploadArchiveChecked!==true||report.backup!==backup?.archive||report.sha256!==backup?.archiveSha256)throw Error('Verified isolated database and uploads required.');
 assertFingerprintMatch(live,restored);
 return {state:'all-public-table-fingerprints-matched',tableCount:Object.keys(live).length,...blocked};
}
export async function configSnapshot(root){
 const p=join(root,'.env.local'),s=await lstat(p);
 if(!s.isFile()||s.size<1||s.size>65536||!same(await realpath(p),p))throw Error('Invalid retained database configuration.');
 const f=await open(p,'r');
 try{
  const raw=await f.readFile(),after=await f.stat(),last=await lstat(p);
  if(raw.length!==s.size||!last.isFile()||!same(await realpath(p),p)||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>s[k]!==after[k]||s[k]!==last[k]))throw Error('Configuration changed.');
  return {digest:hash(raw),options:localConnectionConfig(dotenv.parse(raw).DATABASE_URL)};
 }finally{await f.close();}
}
// Separate instance restore, with optional full public table fingerprints.
export async function restoreForFullComparison(root,backup){
 let report;
 if(process.platform==='win32')report=await runWindowsIsolatedRestore(root,backup,{includeFingerprints:true});
 else if(process.platform==='linux'){
  const {stdout}=await promisify(execFile)('/usr/bin/python3',['-E','-s','-B',fileURLToPath(new URL('./mint/disaster-recovery-test.py',import.meta.url)),join(root,'backups',backup.archive),'--receipt-json','--incident-sha256',backup.archiveSha256,'--node',process.execPath,'--full-fingerprints'],{maxBuffer:8*1024*1024,timeout:1800000});
  const lines=stdout.split(/\r?\n/).filter(x=>x.startsWith('ARS_RESTORE_REPORT='));
  if(lines.length!==1)throw Error('Unique isolated restore report required.');
  report=JSON.parse(lines[0].slice('ARS_RESTORE_REPORT='.length));
 }else throw Error('Unsupported recovery platform.');
 return report;
}
export async function compareIncidentBackup(root,expected,confirmation){
 if(confirmation!=='COMPARE VERIFIED INCIDENT BACKUP'||typeof root!=='string'||!isAbsolute(root)||expected?.database!=='hardware_pos_ars'||! /^\d{1,20}$/.test(expected.systemIdentifier??'')||! /^\d{1,10}$/.test(expected.databaseOid??''))throw Error('Explicit installed database comparison required.');
 root=resolve(root);
 if(!same(await realpath(root),root)||!(await lstat(root)).isDirectory())throw Error('Invalid permanent runtime.');
 const incident=await inspectWriterLoss(root),backup=await verifyIncidentBackup(root),config=await configSnapshot(root);
 if(incident.state!=='reconciliation-required'||backup.state!=='archive-integrity-matched'||backup.incidentDigest!==incident.incidentDigest||!backup.uploadsIncluded||config.options.database!==expected.database)throw Error('Incident-bound full backup required.');
 const report=await restoreForFullComparison(root,backup);
 // SHARE locks require a read-write transaction mode; only SELECT, LOCK,
 // SET LOCAL, cursor operations and ROLLBACK are used on the live cluster.
 const client=new pg.Client({...config.options,query_timeout:60000,options:'-c statement_timeout=60000'});
 return withMaintenanceSession(client,expected.database,async session=>{
  const verify=async()=>{
   await session.assertActive();
   const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
   if(q.rows.length!==1||Object.keys(expected).some(k=>q.rows[0][k]!==expected[k])||session.owner.databaseOid!==expected.databaseOid||(await configSnapshot(root)).digest!==config.digest)throw Error('Registered database identity changed.');
   const b=await verifyIncidentBackup(root);
   if(b.state!=='archive-integrity-matched'||b.incidentDigest!==incident.incidentDigest||b.archive!==backup.archive||b.archiveSha256!==backup.archiveSha256||!b.uploadsIncluded)throw Error('Incident backup evidence changed.');
   await session.assertActive();
  };
  await verify();
  return withMaintenanceTableFence(client,session,async fence=>{
   const live=await fingerprintPublicTables(client);
   const result=compareRestoredTables(live,report.tableFingerprints,report,backup);
   await fence.assertActive();await verify();
   assertFingerprintMatch(live,await fingerprintPublicTables(client));
   await fence.assertActive();
   return {...result,incidentDigest:incident.incidentDigest,archive:backup.archive,archiveSha256:backup.archiveSha256,tableSetDigest:hash(JSON.stringify(Object.entries(live).sort(([a],[b])=>a<b?-1:a>b?1:0))),observationOnly:true};
  });
 });
}
