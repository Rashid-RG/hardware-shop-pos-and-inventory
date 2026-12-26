import {setupProfile} from './writer-loss-setup-review.mjs';
import {creditProfile} from './writer-loss-credit-review.mjs';
// Read-only integrity verification of operator review artifacts; not accounting reconciliation.
import {open,lstat,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {inspectWriterLossReview} from './writer-loss-review.mjs';
const categories=['databaseIdentity','previousSession','recoverableBackup','invoices','payments','inventory','accounting'];
const blocked={startupAllowed:false,recoveryAllowed:false};
async function boundedFile(path,limit){
 const before=await lstat(path);
 if(!before.isFile()||before.size<1||before.size>limit)throw Error('Invalid evidence file.');
 const actual=await realpath(path);
 if(process.platform==='win32'?actual.toLowerCase()!==path.toLowerCase():actual!==path)throw Error('Linked evidence file.');
 const file=await open(path,'r');
 try{
  const current=await file.stat();
  if(!current.isFile()||current.dev!==before.dev||current.ino!==before.ino||current.size!==before.size)throw Error('Evidence changed.');
  const data=Buffer.alloc(before.size+1);
  let offset=0;
  while(offset<data.length){
   const {bytesRead}=await file.read(data,offset,data.length-offset,offset);
   if(!bytesRead)break;
   offset+=bytesRead;
  }
  const after=await file.stat();
  if(offset!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw Error('Evidence changed.');
  return data.subarray(0,offset);
 }finally{await file.close();}
}
const digest=data=>createHash('sha256').update(data).digest('hex');
// The Windows form stores a fixed result before the free-text reference.
// Recognize negative selections only. A positive or legacy note is never
// authorization. Do not interpret words in the optional notes as decisions.
const findings=new Set(['previousSession','invoices','payments','inventory','accounting']);
export function operatorFindingsBlocked(report){
 return report?.unresolvedFindings!==undefined&&
  (!Array.isArray(report.unresolvedFindings)||report.unresolvedFindings.length!==0);
}
export async function verifyWriterLossArtifacts(runtimeRoot){
 const root=resolve(runtimeRoot);
 try{
  const incident=await inspectWriterLoss(root);
  const review=await inspectWriterLossReview(root);
  if(incident.state!=='reconciliation-required'||review.state!=='review-recorded')return {state:'review-unavailable',...blocked};
  const reviewPath=join(root,'.ars-writer-loss-review.json');
  const raw=await boundedFile(reviewPath,8192);
  const record=JSON.parse(raw.toString('utf8'));
  if(record.schema!==1||record.incidentDigest!==incident.incidentDigest||record.operatorAttestationOnly!==true||record.startupAllowed!==false||record.recoveryAllowed!==false)throw Error('Review mismatch.');
  const folder=join(root,'writer-loss-evidence',incident.incidentDigest);
  for(const dir of [join(root,'writer-loss-evidence'),folder]){
   if(!(await lstat(dir)).isDirectory())throw Error('Invalid evidence directory.');
   const actual=await realpath(dir);
   if(process.platform==='win32'?actual.toLowerCase()!==dir.toLowerCase():actual!==dir)throw Error('Linked evidence directory.');
  }
  const checks=[],unresolvedFindings=[];
  for(const category of categories){
   try{
    const data=await boundedFile(join(folder,category+'.json'),4*1024*1024);
    const matched=digest(data)===record.evidence?.[category];
    // Each artifact must explicitly refer to this incident and category.
    const item=JSON.parse(data.toString('utf8'));
    if(findings.has(category)&&typeof item.operatorFinding==='string'&&
       /^[^|\r\n]+ - (Difference found|Unable to verify) \| Record /.test(item.operatorFinding)){
     unresolvedFindings.push(category);
    }
    checks.push({category,matched:matched&&item.schema===1&&item.incidentDigest===incident.incidentDigest&&item.category===category});
   }catch{checks.push({category,matched:false});}
  }
  const final=await inspectWriterLoss(root);
  if(final.incidentDigest!==incident.incidentDigest||digest(await boundedFile(reviewPath,8192))!==digest(raw))throw Error('Review changed during inspection.');
  const intact=checks.every(x=>x.matched);
  return {state:intact?'artifact-integrity-matched':'artifact-mismatch',checks,
   ...(intact&&unresolvedFindings.length?{unresolvedFindings}:{}),accountingVerified:false,...blocked};
 }catch{return {state:'unreadable-or-invalid',...blocked};}
}

// A follow-up is a separate attestation, never input to an approval decision.
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function findingFollowupScope(report,evidence){
 const topics=report?.unresolvedFindings;
 if(!Array.isArray(topics)||!topics.length||new Set(topics).size!==topics.length||
    !topics.every(key=>findings.has(key))||report.reviewEntry!=='retained'||!hex(report.reviewIncident)||
    report.startupAllowed!==false||report.recoveryAllowed!==false||
    !['incidentRetained','databaseIdentityMatched','noDatabaseActivityObserved','evidenceIntegrityMatched','restoreReceiptMatched'].every(k=>report.checks?.[k]===true)||
    report.reconciliation?.consistentAcrossSections!==true||evidence?.state!=='evidence-matched'||!hex(evidence.evidenceDigest))return null;
 const sections=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
 if(!(setupProfile(evidence.sections)&&setupProfile(report.reconciliation.sections))&&!(creditProfile(evidence.sections)&&creditProfile(report.reconciliation.sections))&&!sections.every(k=>['selected-checks-match','estimate-review','no-coverage','review-required'].includes(evidence.sections?.[k])&&report.reconciliation.sections?.[k]===evidence.sections[k]))return null;
 return {incidentDigest:report.reviewIncident,evidenceDigest:evidence.evidenceDigest,topics:[...topics]};
}
const followupPath=(root,scope)=>join(root,'writer-loss-evidence',scope.incidentDigest,'operator-followup.json');
export async function findingFollowupStatus(root,scope){
 if(!hex(scope?.incidentDigest)||!hex(scope?.evidenceDigest))return 'unavailable';
 const path=followupPath(root,scope);
 try{
  try{await lstat(path);}catch(e){if(e.code==='ENOENT')return 'missing';throw e;}
  const r=JSON.parse((await boundedFile(path,8192)).toString('utf8'));
  return validFollowupRecord(r,scope)?'recorded':'conflict';
 }catch{return 'conflict';}
}
function validFollowupRecord(r,scope){
  return r.schema===1&&r.kind==='operator-followup'&&r.incidentDigest===scope.incidentDigest&&r.evidenceDigest===scope.evidenceDigest&&
   JSON.stringify(r.topics)===JSON.stringify(scope.topics)&&hex(r.referenceDigest)&&hex(r.operatorRevision)&&hex(r.reviewerRevision)&&
   r.operatorRevision!==r.reviewerRevision&&r.observationOnly===true&&r.startupAllowed===false&&r.recoveryAllowed===false&&
   r.accountingVerified===false&&typeof r.recordedAt==='string'&&Number.isFinite(Date.parse(r.recordedAt));
}
// Only a fresh pair and original reference can reproduce this observation.
// This proof is never a credential-bound approval or a restart token.
export async function verifyFollowupRecord(root,scope,pair,reference){
 if(!hex(scope?.incidentDigest)||!hex(scope?.evidenceDigest)||!Array.isArray(scope.topics)||!scope.topics.length||
    !scope.topics.every(k=>findings.has(k))||!validFollowupPair(pair,reference))throw Error('Independent verification required.');
 const raw=await boundedFile(followupPath(root,scope),8192);
 const r=JSON.parse(raw.toString('utf8'));
 if(!validFollowupRecord(r,scope)||r.operatorRevision!==pair.operator.revisionDigest||
    r.reviewerRevision!==pair.reviewer.revisionDigest||r.referenceDigest!==digest(Buffer.from(reference.trim())))
  throw Error('Saved follow-up no longer matches.');
 return {state:'followup-rechecked',reviewDigest:digest(raw),observationOnly:true,...blocked};
}
function validFollowupPair(pair,reference){
 if(pair?.state!=='distinct-admin-credentials-verified'||pair.credentialsVerified!==true||pair.distinctAccountsVerified!==true||
    pair.recoveryAllowed!==false||pair.startupAllowed!==false||!['operator','reviewer'].every(k=>typeof pair[k]?.id==='string'&&pair[k].id&&hex(pair[k].revisionDigest))||
    pair.operator.id===pair.reviewer.id||pair.operator.revisionDigest===pair.reviewer.revisionDigest||
    typeof reference!=='string'||!reference.trim()||reference.length>240||/[\x00-\x1f\x7f]/.test(reference))return false;
 return true;
}
export async function retainFindingFollowup(root,scope,pair,reference){
 if(!validFollowupPair(pair,reference))throw Error('Independent review required.');
 const verified=await verifyWriterLossArtifacts(root);
 if(verified.state!=='artifact-integrity-matched'||!verified.unresolvedFindings?.length||
    JSON.stringify(verified.unresolvedFindings)!==JSON.stringify(scope?.topics)||
    (await inspectWriterLoss(root)).incidentDigest!==scope.incidentDigest||
    await findingFollowupStatus(root,scope)!=='missing')throw Error('Follow-up unavailable.');
 const record={schema:1,kind:'operator-followup',incidentDigest:scope.incidentDigest,evidenceDigest:scope.evidenceDigest,
  topics:verified.unresolvedFindings,operatorRevision:pair.operator.revisionDigest,reviewerRevision:pair.reviewer.revisionDigest,
  referenceDigest:digest(Buffer.from(reference.trim())),recordedAt:new Date().toISOString(),observationOnly:true,accountingVerified:false,...blocked};
 const path=followupPath(root,scope);
 const file=await open(path,'wx',0o600);
 try{await file.writeFile(JSON.stringify(record)+'\n');await file.sync();}finally{await file.close();}
 if(process.platform!=='win32'){
  const dir=await open(join(root,'writer-loss-evidence',scope.incidentDigest),'r');
  try{await dir.sync();}finally{await dir.close();}
 }
 const final=await verifyWriterLossArtifacts(root);
 if(final.state!=='artifact-integrity-matched'||JSON.stringify(final.unresolvedFindings)!==JSON.stringify(scope.topics)||
    await findingFollowupStatus(root,scope)!=='recorded'||(await inspectWriterLoss(root)).incidentDigest!==scope.incidentDigest)throw Error('Follow-up requires inspection.');
 return {state:'followup-recorded',observationOnly:true,...blocked};
}

// Presentation only. Existing comparison files suppress duplicate work.
// Their presence never replaces credential or database verification.
export async function followupComparisonStatus(root,scope){
 if(await findingFollowupStatus(root,scope)!=='recorded')return 'unavailable';
 try{
  const raw=await boundedFile(followupPath(root,scope),8192);
  if(!validFollowupRecord(JSON.parse(raw.toString('utf8')),scope))return 'unavailable';
  const id=digest(raw);
  const file=join(root,'writer-loss-evidence',scope.incidentDigest,'protected-followup-'+id+'.json');
  try{await lstat(file);}catch(e){if(e.code==='ENOENT')return 'pending';throw e;}
  const r=JSON.parse((await boundedFile(file,65536)).toString('utf8'));
  return r.schema===1&&r.state==='protected-followup-observed'&&r.reviewDigest===id&&r.closureBinding===null&&
   r.incidentDigest===scope.incidentDigest&&r.evidenceDigest===scope.evidenceDigest&&r.fullPublicTablesMatched===true&&
   r.sectionStatusesMatched===true&&r.startupAllowed===false&&r.recoveryAllowed===false?'on-file':'unavailable';
 }catch{return 'unavailable';}
}
