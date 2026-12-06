// Explicit incident quarantine: no normal shutdown success or startup authorization.
import {open,lstat,realpath} from 'node:fs/promises';
import {isAbsolute,resolve,join} from 'node:path';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
export const INCIDENT_DRAIN_EXIT=23;
export async function drainIncidentSession(root,pid,incidentDigest,{drainPool,closeWriter}){
 if(!isAbsolute(root)||!Number.isSafeInteger(pid)||pid<1||! /^[a-f0-9]{64}$/.test(incidentDigest??'')||typeof drainPool!=='function'||typeof closeWriter!=='function')throw Error('Invalid incident drain request.');
 root=resolve(root);
 if(!(await lstat(root)).isDirectory()||(process.platform==='win32'?(await realpath(root)).toLowerCase()!==root.toLowerCase():(await realpath(root))!==root))throw Error('Invalid incident runtime.');
 const verify=async()=>{
  const i=await inspectWriterLoss(root);
  if(i.state!=='reconciliation-required'||i.pid!==pid||i.incidentDigest!==incidentDigest)throw Error('Incident identity changed.');
 };
 const receipt=join(root,'.ars-writer-drain.json');
 await verify();
 try{await lstat(receipt);throw Error('Existing drain observation must be retained.');}catch(e){if(e.code!=='ENOENT')throw e;}
 // No timeout-based cancellation or forced close of checked-out pool clients.
 await drainPool();
 await verify();
 await closeWriter();
 await verify();
 const record={schema:1,kind:'incident-session-drained',pid,incidentDigest,recordedAt:new Date().toISOString(),poolDrained:true,writerSessionClosed:true,businessOperationsReconciled:false,otherSessionsAbsentVerified:false,ordinaryShutdownVerified:false,startupAllowed:false,recoveryAllowed:false};
 const f=await open(receipt,'wx',0o600);
 try{await f.writeFile(JSON.stringify(record)+'\n');await f.sync();}finally{await f.close();}
 if(process.platform!=='win32'){const dir=await open(root,'r');try{await dir.sync();}finally{await dir.close();}}
 await verify();
 return record;
}
