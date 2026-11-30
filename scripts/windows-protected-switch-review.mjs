// Installed Windows protected review only. Never starts a POS or changes a release.
import pg from 'pg';
import dotenv from 'dotenv';
import {realpathSync,openSync,closeSync,writeFileSync,fsyncSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readProtectedSwitchBinding} from './windows-protected-switch-binding.mjs';
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertMaintenanceClusterMatch,readProtectedMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
async function main(){
 if(process.platform!=='win32'||process.argv.length!==4||!process.env.LOCALAPPDATA||process.env.ARS_RUNTIME_ROOT!==undefined)throw Error('Installed Windows review required.');
 const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
 const state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor');
 const [recoveryId,intentDigest]=process.argv.slice(2);
 const inspect=()=>readProtectedSwitchBinding(root,state,recoveryId,intentDigest);
 const initial=inspect(),config=resolveWindowsMaintenanceDatabase(dotenv.parse(initial.configRaw));
 if(config.database!==initial.expected.database)throw Error('Configured database differs from retained binding.');
 const client=new pg.Client(config.connection);
 const result=await withMaintenanceSession(client,config.database,session=>withMaintenanceTableFence(client,session,async fence=>{
  const check=async()=>{
   await fence.assertActive();
   const current=inspect();
   for(const key of ['intentDigest','proposalDigest','receiptDigest','maintenanceDigest','configDigest'])if(current[key]!==initial[key])throw Error('Switch binding changed.');
   assertMaintenanceClusterMatch(initial.expected,current.expected);
   await fence.assertActive();
  };
  const scope=Object.freeze({owner:fence.owner,signal:fence.signal,assertActive:check});
  await check();
  assertMaintenanceClusterMatch(initial.expected,await readProtectedMaintenanceClusterIdentity(client,scope));
  await check();
  // Resolve and rehash both executable trees while the real maintenance
  // gate, writer lease and table fence are held. No pointer is changed.
  const verifySelection=async()=>{
   await check();
   const powershell=join(process.env.SystemRoot||'','System32','WindowsPowerShell','v1.0','powershell.exe');
   const helper=join(root,'scripts','verify-windows-release-selection.ps1');
   const {stdout}=await promisify(execFile)(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-CandidateVersion',initial.candidateVersion,'-CandidateDigest',initial.candidateDigest,'-PreviousBuildDigest',initial.previousBuildDigest],{windowsHide:true,timeout:180000,signal:scope.signal,maxBuffer:65536});
   const selected=JSON.parse(stdout);
   const candidate=join(state,'prepared-releases',initial.candidateVersion);
   if(selected.schema!==1||selected.selectionVerified!==true||selected.previousProject?.toLowerCase()!==root.toLowerCase()||selected.candidateProject?.toLowerCase()!==candidate.toLowerCase()||selected.candidateVersion!==initial.candidateVersion||selected.candidateDigest!==initial.candidateDigest||selected.previousBuildDigest!==initial.previousBuildDigest||typeof selected.previousVersion!=='string'||!['activationAllowed','startupAllowed','rollbackAllowed'].every(k=>selected[k]===false))throw Error('Release selection result mismatch.');
   await check();
   return selected;
  };
  const selection=await verifySelection();
  const record={schema:1,kind:'windows-protected-release-selection',switchId:initial.switchId,intentDigest,proposalDigest:initial.proposalDigest,receiptDigest:initial.receiptDigest,selection,activationAllowed:false,startupAllowed:false,rollbackAllowed:false,continuousExclusionVerified:false};
  const bytes=Buffer.from(JSON.stringify(record)+'\n');
  const path=join(state,'update-recovery',recoveryId,'release-selection-'+initial.switchId+'.json');
  await check();
  let fd;
  try{fd=openSync(path,'wx',0o600);}catch(error){if(error.code!=='EEXIST')throw error;}
  if(fd!==undefined){try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}}
  if(!readBoundFile(path,16384).equals(bytes))throw Error('Retained release selection differs.');
  await check();
  const selectionDigest=createHash('sha256').update(bytes).digest('hex').toUpperCase();
  const powershell=join(process.env.SystemRoot||'','System32','WindowsPowerShell','v1.0','powershell.exe');
  const {stdout}=await promisify(execFile)(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(root,'scripts','prepare-windows-protected-transaction.ps1'),'-RecoveryId',recoveryId,'-SwitchId',initial.switchId,'-SelectionDigest',selectionDigest],{windowsHide:true,timeout:60000,signal:scope.signal,maxBuffer:65536});
  const transaction=JSON.parse(stdout);
  if(transaction.schema!==1||transaction.kind!=='windows-prepared-switch-transaction'||transaction.switchId!==initial.switchId||transaction.selectionDigest!==selectionDigest||transaction.phase!=='prepared'||!['journalDigest','pointerDigest'].every(k=>typeof transaction[k]==='string'&&/^[A-F0-9]{64}$/.test(transaction[k]))||!['activationAllowed','startupAllowed','rollbackAllowed'].every(k=>transaction[k]===false))throw Error('Prepared transaction mismatch.');
  await check();
  return {transaction,selection,selectionDigest,schema:1,kind:'windows-protected-switch-review',intentDigest,proposalDigest:initial.proposalDigest,receiptDigest:initial.receiptDigest,database:config.database,maintenanceLocksObserved:true,publicTableLocksObserved:true,activationAllowed:false,startupAllowed:false,rollbackAllowed:false,continuousExclusionVerified:false};
 }));
 // Locks have been released. This is historical observation, not authorization.
 console.log(JSON.stringify(result));
}
main().catch(()=>{console.error('Protected Windows switch review blocked. Maintenance evidence retained.');process.exitCode=1;});
