// Graphical backup test: isolated restore only. Does not create review/clearance evidence.
import {lstat,realpath,open,mkdir} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {runWindowsIsolatedRestore} from './writer-loss-windows-restore.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,liveRestoreApproved:false};
const tables=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
export function validArchiveName(name){return typeof name==='string'&&/^ars-[A-Za-z0-9_-]+-(with-uploads|database-only)\.dump$/.test(name);}
export function validTestReport(report,archive,hash,uploads){
 return report?.backup===archive&&report.sha256===hash&&report.restoreTestPassed===true&&report.liveRestoreApproved===false&&report.isolation==='separate-postgres-instance'&&report.liveVolumeMounted===false&&report.publishedPort===false&&(!uploads||report.uploadArchiveChecked===true)&&tables.every(t=>Number.isSafeInteger(report.counts?.[t])&&report.counts[t]>=0);
}
async function plain(path,dir){
 const s=await lstat(path),actual=await realpath(path);
 if((dir?!s.isDirectory():!s.isFile())||(process.platform==='win32'?actual.toLowerCase()!==path.toLowerCase():actual!==path))throw Error('Invalid backup path.');
}
async function digest(path){const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex');}
export async function testManagedBackup(root,archive,confirmation){
 if(confirmation!=='TEST ISOLATED BACKUP'||!isAbsolute(root)||!validArchiveName(archive)||!['win32','linux'].includes(process.platform))throw Error('Explicit managed backup test required.');
 root=resolve(root);await plain(root,true);
 const incident=await inspectWriterLoss(root);
 if(incident.state!=='reconciliation-required')throw Error('Retained incident required.');
 const folder=join(root,'backups'),path=join(folder,archive);
 await plain(folder,true);await plain(path,false);
 await verifyBackup(path);
 const sha=await digest(path),uploads=archive.endsWith('-with-uploads.dump');
 let report;
 if(process.platform==='win32'){
  report=await runWindowsIsolatedRestore(root,{state:'archive-integrity-matched',archive,archiveSha256:sha,uploadsIncluded:uploads});
 }else{
  const env={...process.env};for(const key of ['NODE_OPTIONS','NODE_PATH','PYTHONPATH','PYTHONHOME','PYTHONPYCACHEPREFIX'])delete env[key];
  const {stdout}=await promisify(execFile)('/usr/bin/python3',['-E','-s','-B',fileURLToPath(new URL('./mint/disaster-recovery-test.py',import.meta.url)),path,'--receipt-json','--incident-sha256',sha,'--node',process.execPath],{env,maxBuffer:4*1024*1024});
  const lines=stdout.split(/\r?\n/).filter(x=>x.startsWith('ARS_RESTORE_REPORT='));
  if(lines.length!==1)throw Error('Restore report unavailable.');
  report=JSON.parse(lines[0].slice('ARS_RESTORE_REPORT='.length));
 }
 await verifyBackup(path);
 if(!validTestReport(report,archive,sha,uploads)||await digest(path)!==sha||(await inspectWriterLoss(root)).incidentDigest!==incident.incidentDigest)throw Error('Backup or incident evidence changed.');
 const reports=join(root,'recovery-backup-tests');await mkdir(reports,{recursive:true,mode:0o700});await plain(reports,true);
 const file=await open(join(reports,randomUUID()+'.json'),'wx',0o600);
 try{await file.writeFile(JSON.stringify({schema:1,kind:'standalone-isolated-backup-test',incidentDigest:incident.incidentDigest,backup:archive,sha256:sha,counts:report.counts,uploadArchiveChecked:report.uploadArchiveChecked,testedAt:report.testedAt,restoreTestPassed:true,...blocked})+'\n');await file.sync();}finally{await file.close();}
 return {restoreTestPassed:true,reportRetained:true,...blocked};
}
// Node's test discovery includes this CLI filename; do not execute the CLI in its test worker.
if(!process.env.NODE_TEST_CONTEXT&&process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{if(process.argv.length!==5)throw Error('Expected managed backup test arguments.');console.log(JSON.stringify(await testManagedBackup(...process.argv.slice(2))));}
 catch{console.error('Isolated backup test unavailable or failed. No live restore authorized.');process.exitCode=1;}
}
