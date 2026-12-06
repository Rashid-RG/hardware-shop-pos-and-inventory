// Prepare incident review artifacts; never repair or clear an incident.
import {open,lstat,realpath,mkdir} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {offlineRecoveryDiagnostics} from './writer-loss-offline-diagnostics.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {recordWriterLossReview} from './writer-loss-review.mjs';
import {verifyWriterLossArtifacts} from './writer-loss-artifacts.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,continuousExclusionVerified:false};
const keys=['previousSession','invoices','payments','inventory','accounting'];
export function validNotes(notes){
 return notes&&Object.keys(notes).length===keys.length&&keys.every(k=>typeof notes[k]==='string'&&notes[k]===notes[k].trim()&&notes[k].length>=1&&notes[k].length<=2000&&!/[\x00-\x1f\x7f]/.test(notes[k]));
}
export function reviewObservationValid(report){
 return report?.startupAllowed===false&&report.recoveryAllowed===false&&report.checks?.incidentRetained===true&&report.checks?.databaseIdentityMatched===true&&report.checks?.noDatabaseActivityObserved===true&&report.reconciliation?.consistentAcrossSections===true;
}
async function plain(path,dir){
 const s=await lstat(path),actual=await realpath(path);
 if((dir?!s.isDirectory():!s.isFile())||(process.platform==='win32'?actual.toLowerCase()!==path.toLowerCase():actual!==path))throw Error('Invalid review path.');
}
async function absent(path){try{await lstat(path);throw Error('Existing review evidence must be retained.');}catch(e){if(e.code!=='ENOENT')throw e;}}
async function digest(path){const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex');}
async function writeNew(path,record){
 const bytes=Buffer.from(JSON.stringify(record)+'\n'),file=await open(path,'wx',0o600);
 try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
 return createHash('sha256').update(bytes).digest('hex');
}
export async function prepareIncidentReview(root,expected,archive,notes,confirmation){
 if(confirmation!=='PREPARE INCIDENT REVIEW'||!isAbsolute(root)||!validNotes(notes)||!/^ars-[A-Za-z0-9_-]+-(with-uploads|database-only)\.dump$/.test(archive))throw Error('Explicit review input required.');
 root=resolve(root);await plain(root,true);
 const incident=await inspectWriterLoss(root);
 if(incident.state!=='reconciliation-required')throw Error('Retained incident required.');
 const base=join(root,'writer-loss-evidence'),folder=join(base,incident.incidentDigest),backupDir=join(root,'backups'),backup=join(backupDir,archive);
 await absent(join(root,'.ars-writer-loss-review.json'));await absent(folder);
 await plain(backupDir,true);await plain(backup,false);await verifyBackup(backup);
 const sha=await digest(backup),report=await offlineRecoveryDiagnostics(root,expected);
 if(!reviewObservationValid(report)||(await inspectWriterLoss(root)).incidentDigest!==incident.incidentDigest)throw Error('Database identity, settled session and snapshot required.');
 await verifyBackup(backup);
 if(await digest(backup)!==sha)throw Error('Backup changed.');
 const sections=report.reconciliation.sections;
 const fields={
  databaseIdentity:{database:expected.database,systemIdentifier:expected.systemIdentifier,databaseOid:expected.databaseOid,identityObserved:true},
  previousSession:{operatorFinding:notes.previousSession,noDatabaseActivityObserved:true},
  recoverableBackup:{archive,archiveSha256:sha,checksumVerified:true,restoreTestPassed:false},
  invoices:{operatorFinding:notes.invoices,diagnosticStatus:sections.business},
  payments:{operatorFinding:notes.payments,diagnosticStatus:sections.financial},
  inventory:{operatorFinding:notes.inventory,diagnosticStatus:sections.inventory},
  accounting:{operatorFinding:notes.accounting,diagnosticSections:sections}
 };
 await mkdir(base,{recursive:true,mode:0o700});await plain(base,true);
 await mkdir(folder,{mode:0o700});await plain(folder,true);
 const hashes={};
 for(const [category,details] of Object.entries(fields)){
  hashes[category]=await writeNew(join(folder,category+'.json'),{schema:1,incidentDigest:incident.incidentDigest,category,observedAt:new Date().toISOString(),operatorAttestationOnly:true,...details,...blocked});
 }
 const after=await offlineRecoveryDiagnostics(root,expected);
 if(!reviewObservationValid(after)||JSON.stringify(after.reconciliation.sections)!==JSON.stringify(sections)||(await inspectWriterLoss(root)).incidentDigest!==incident.incidentDigest||await digest(backup)!==sha)throw Error('Review evidence changed; partial evidence retained.');
 await verifyBackup(backup);
 if(process.platform!=='win32'){const dir=await open(folder,'r');try{await dir.sync();}finally{await dir.close();}}
 await recordWriterLossReview(root,hashes,'RECORD INCIDENT REVIEW');
 if((await verifyWriterLossArtifacts(root)).state!=='artifact-integrity-matched')throw Error('Retained review requires support.');
 return {reviewRecorded:true,incidentRetained:true,restoreReceiptRequired:true,...blocked};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==9)throw Error('Expected review arguments.');
  const [root,database,systemIdentifier,databaseOid,archive,payload,confirmation]=process.argv.slice(2);
  if(payload.length>60000||!/^[A-Za-z0-9+/]+={0,2}$/.test(payload))throw Error('Invalid review payload.');
  const notes=JSON.parse(Buffer.from(payload,'base64').toString('utf8'));
  console.log(JSON.stringify(await prepareIncidentReview(root,{database,systemIdentifier,databaseOid},archive,notes,confirmation)));
 }catch{console.error('Incident review preparation blocked; retained evidence remains protected.');process.exitCode=1;}
}
