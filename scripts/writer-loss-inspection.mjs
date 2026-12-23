// Read-only incident evidence inspection. Never removes the startup marker.
import {lstat,realpath,open,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const blocked={startupAllowed:false,recoveryAllowed:false,requiresReview:true};
export async function inspectWriterLoss(runtimeRoot){
 try{
  const root=resolve(runtimeRoot);
  const actual=await realpath(root);
  if(!(await lstat(root)).isDirectory()||(process.platform==='win32'?actual.toLowerCase()!==root.toLowerCase():actual!==root))throw Error('Invalid runtime directory.');
  const target=join(root,'.ars-writer-loss.json');
  let stat;
  try{stat=await lstat(target);}catch(e){if(e.code==='ENOENT')return {state:'absent',startupAllowed:false,recoveryAllowed:false,requiresReview:false};throw e;}
  if(!stat.isFile()||stat.size<1||stat.size>8192)throw Error('Invalid incident evidence.');
  const file=await open(target,'r');
  let raw;
  try{
   const actualStat=await file.stat();
   if(!actualStat.isFile()||actualStat.dev!==stat.dev||actualStat.ino!==stat.ino||actualStat.size!==stat.size)throw Error('Incident changed.');
   const buffer=Buffer.alloc(8193);
   const {bytesRead}=await file.read(buffer,0,buffer.length,0);
   if(bytesRead!==stat.size)throw Error('Incident changed.');
   raw=buffer.subarray(0,bytesRead);
  }finally{await file.close();}
  const record=JSON.parse(raw.toString('utf8'));
  if(record.schema!==1||!['writer-lease-lost','interrupted-write'].includes(record.reason)||record.reconciliationRequired!==true||!Number.isSafeInteger(record.pid)||record.pid<=0||typeof record.recordedAt!=='string'||!Number.isFinite(Date.parse(record.recordedAt)))throw Error('Invalid incident record.');
  return {state:'reconciliation-required',recordedAt:record.recordedAt,pid:record.pid,incidentDigest:createHash('sha256').update(raw).digest('hex'),...blocked};
 }catch{return {state:'unreadable-or-invalid',...blocked};}
}

// Presentation hint only. prepareIncidentReview still checks both paths and
// uses exclusive creation. A partial evidence folder also prevents a retry.
export async function inspectReviewEntry(root,incident){
 if(incident?.state!=='reconciliation-required'||!/^[a-f0-9]{64}$/.test(incident.incidentDigest))return 'unknown';
 const exists=async p=>{try{return await lstat(p);}catch(e){if(e.code!=='ENOENT')throw e;return null;}};
 try{
  if(await exists(join(root,'.ars-writer-loss-review.json')))return 'retained';
  const base=join(root,'writer-loss-evidence'),folder=await exists(base);
  if(folder){
   if(!folder.isDirectory())return 'unknown';
   if(await exists(join(base,incident.incidentDigest)))return 'retained';
  }
  return 'new';
 }catch{return 'unknown';}
}

// Optional display hint for a managed Windows session. It is never evidence
// of a settled transaction, permission to restart, or proof of sleep.
export async function observedHeartbeatTimeout(root,incident,state){
 return !!(await inspectHeartbeatTimeout(root,incident,state));
}
export async function inspectHeartbeatTimeout(root,incident,state){
 try{
  const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  if(!same(root,join(state,'runtime'))||incident?.state!=='reconciliation-required')return false;
  const control=join(state,'desktop-control');
  if(!same(await realpath(control),control)||!(await lstat(control)).isDirectory())return false;
  const read=async path=>{
   const stat=await lstat(path);
   if(!stat.isFile()||stat.nlink!==1||stat.size<1||stat.size>8192)throw Error('Invalid diagnostic');
   const file=await open(path,'r');
   try{
    const actual=await file.stat();
    if(actual.dev!==stat.dev||actual.ino!==stat.ino||actual.size!==stat.size)throw Error('Changed diagnostic');
    const data=Buffer.alloc(8193);
    if((await file.read(data,0,data.length,0)).bytesRead!==stat.size)throw Error('Changed diagnostic');
    return data.subarray(0,stat.size);
   }finally{await file.close();}
  };
  const marker=await read(join(root,'.ars-writer-loss.json'));
  if(createHash('sha256').update(marker).digest('hex')!==incident.incidentDigest)return false;
  const current=JSON.parse(marker.toString('utf8'));
  if(current.reason!=='writer-lease-lost'||current.pid!==incident.pid||current.recordedAt!==incident.recordedAt)return false;
  const candidates=(await readdir(control)).filter(n=>/^session-diagnostic-[a-f0-9]{32}-writer-cause\.json$/.test(n));
  if(candidates.length>128)return false;
  let match=null;
  for(const name of candidates){
   const record=JSON.parse((await read(join(control,name))).toString('utf8'));
   const delta=Date.parse(record.recordedAt)-Date.parse(current.recordedAt);
   if(record.pid!==current.pid||!Number.isFinite(delta)||Math.abs(delta)>60000)continue;
   if(match||record.schema!==1||record.kind!=='windows-writer-failure-diagnostic'||
      record.pipe!=='ars-pos-'+name.slice(19,51)||!/^[a-f0-9]{64}$/.test(record.checkpointDigest)||
      record.startupAllowed!==false||record.recoveryAllowed!==false)return false;
   match=record;
  }
  if(match?.origin!=='heartbeat'||match.classification!=='query-read-timeout'||match.startupGateHeld!==false)return false;
  const timeout={heartbeatTimeoutObserved:true};
  const prior=match.beforeLoss;
  if(!prior||prior.incidentDigest!==incident.incidentDigest||!Number.isSafeInteger(prior.sequence)||prior.sequence<2)return timeout;
  // Older versions have no pre-loss evidence. Missing or changed files may
  // suppress the idle hint, never remove the incident or grant authority.
  try{
   const checkpoint=join(control,'session-checkpoint-'+match.pipe.slice(8)+'.json');
   const raw=await read(checkpoint),r=JSON.parse(raw.toString('utf8'));
   const hash=value=>createHash('sha256').update(value).digest('hex');
   if(hash(raw)!==match.checkpointDigest||r.schema!==1||r.kind!=='windows-desktop-session-checkpoint'||
      r.pid!==current.pid||r.pipe!==match.pipe||r.phase!=='busy'||r.activationAllowed!==false||
      r.sequence!==prior.sequence+1||hash(JSON.stringify({...r,sequence:prior.sequence,phase:'idle'})+'\n')!==prior.idleDigest)return timeout;
   if((await readdir(control)).some(n=>/^commit-intent-/i.test(n))||
      !(await read(checkpoint)).equals(raw)||!(await read(join(root,'.ars-writer-loss.json'))).equals(marker))return timeout;
   return {...timeout,idleBeforeTimeoutObserved:true};
  }catch{return timeout;}
 }catch{return false;}
}

// Display only. Verification can create absent evidence, never replace a
// conflicting receipt, request or snapshot. Do not expose any record values.
export function retainedReviewHint({receipt,request,evidence,report,decision,closureEnabled}){
 if(report?.startupAllowed!==false||report.recoveryAllowed!==false||
    decision?.startupAllowed!==false||decision.recoveryAllowed!==false||
    report.reviewEntry!=='retained'||report.checks?.incidentRetained!==true||
    report.checks.databaseIdentityMatched!==true||report.checks.noDatabaseActivityObserved!==true||
    report.checks.evidenceIntegrityMatched!==true||report.reconciliation?.consistentAcrossSections!==true)return 'check-failed';
 const missing=evidence?.state==='evidence-missing';
 const blocked=decision.state==='approval-preflight-blocked';
 if(receipt==='restore-receipt-missing'&&report.checks.restoreReceiptMatched===false){
  return blocked&&missing&&request==='request-missing'?'resume-receipt':'receipt-conflict';
 }
 if(receipt!=='restore-receipt-matched'||report.checks.restoreReceiptMatched!==true)return 'receipt-conflict';
 if(missing&&blocked){
  if(request==='request-missing')return 'resume-request';
  if(request==='request-matched')return 'resume-snapshot';
  return 'request-conflict';
 }
 if(evidence?.state!=='evidence-matched')return 'snapshot-conflict';
 const keys=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
 if(keys.some(k=>!Object.hasOwn(evidence.sections??{},k)||!Object.hasOwn(report.reconciliation.sections??{},k)))return 'check-failed';
 if(keys.some(k=>evidence.sections[k]!==report.reconciliation.sections[k]))return 'snapshot-changed';
 if(blocked)return 'checks-open';
 if(decision.state!=='approval-preflight-matched')return 'check-failed';
 return closureEnabled===true?'review-only':'closure-disabled';
}
