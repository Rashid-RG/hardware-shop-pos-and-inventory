// Non-authorizing review of the one reported Dell TEST incident. The
// fingerprint is domain-separated so no raw incident ID is distributed.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {join} from 'node:path';
import {lstatSync,realpathSync,readFileSync,readdirSync} from 'node:fs';
const pin='ff4e3d8bbd015f513f8a6a2616eec4843802dcdf7c4b081afa6f4b96f337f8b8';
const hash=b=>createHash('sha256').update(b).digest('hex');
const requireMatch=(ok,reviewCode='INCIDENT')=>{if(!ok)throw Object.assign(Error('Interrupted request could not be verified.'),{reviewCode});};
export const isReported=d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d)&&hash('ARS Dell TEST cloud POST review v1|'+d)===pin;
export function readCaseFile(file,limit=98304){
 const s=lstatSync(file);
 requireMatch(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=limit&&realpathSync.native(file).toLowerCase()===file.toLowerCase());
 const raw=readFileSync(file),end=lstatSync(file);
 requireMatch(raw.length===s.size&&['dev','ino','size','mtimeMs','ctimeMs','nlink'].every(k=>s[k]===end[k]));
 return {raw,digest:hash(raw),time:s.mtimeMs};
}
export function assertNoConflict(loc,id,digest){
 requireMatch(!readdirSync(loc.control).some(n=>/^(commit-intent-|maintenance|activation|handoff-|installed-update-pending|repair-|cloud-|runtime-|switch-journal|release-selection|journal-history-)/i.test(n)||
   (n.toLowerCase().startsWith('session-diagnostic-'+id+'-')&&n!=='session-diagnostic-'+id+'-activity-failed.json')),'MIXED');
 requireMatch(!readdirSync(loc.runtime).some(n=>n.toLowerCase()==='writer-loss-observation-'+digest+'.json'||
  (/^\.ars-(writer-|support-review|recovery-request|reconciliation-evidence|authenticated-review|recovery-review-decision)/i.test(n)&&!['.ars-writer-loss.json','.ars-writer-drain.json'].includes(n))),'MIXED');
}
export function readCloudEvidence(loc,incident,project,version,preStop=false){
 const {pid,incidentDigest,recordedAt}=incident;
 requireMatch(version==='1.1.12'&&project===join(loc.state,'prepared-releases',version)&&
  loc.control===join(loc.state,'desktop-control')&&loc.runtime===join(loc.state,'runtime')&&
  incident.state==='reconciliation-required'&&isReported(incidentDigest)&&Number.isSafeInteger(pid)&&pid>0);
 const files=[],digests=[];
 function read(root,name){
  const file=join(root,name),s=readCaseFile(file);
  files.push(file);digests.push(s.digest);
  return JSON.parse(s.raw.toString('utf8').replace(/^\uFEFF/,''));
 }
 const m=read(loc.runtime,'.ars-writer-loss.json');
 const at=Date.parse(recordedAt);
 requireMatch(digests[0]===incidentDigest&&m.schema===1&&m.reason==='interrupted-write'&&m.pid===pid&&
  m.recordedAt===recordedAt&&m.reconciliationRequired===true&&at<=Date.now()&&Date.now()-at<604800000);
 const sel=read(loc.control,'installed-selected-release.json');
 requireMatch(sel.schema===1&&sel.kind==='installed-release-pointer'&&sel.activationAllowed===false&&sel.version===version&&sel.project===project);
 let drainedAt;
 if(!preStop){
  const d=read(loc.runtime,'.ars-writer-drain.json');
  requireMatch(d.schema===1&&d.kind==='incident-session-drained'&&d.pid===pid&&d.incidentDigest===incidentDigest&&
   d.poolDrained===true&&d.writerSessionClosed===true&&d.ordinaryShutdownVerified===false&&
   d.businessOperationsReconciled===false&&d.otherSessionsAbsentVerified===false&&d.startupAllowed===false&&
   d.recoveryAllowed===false&&Date.parse(d.recordedAt)>=at&&Date.parse(d.recordedAt)<=Date.now(),'SESSION');
  drainedAt=d.recordedAt;
 }
 const i=read(loc.control,'instance.json');
 requireMatch(i.schema===1&&i.pid===pid&&i.project===project&&typeof i.startedUtc==='string'&&/^[1-9]\d{0,18}$/.test(i.startedUtc)&&/^ars-pos-[a-f0-9]{32}$/.test(i.pipe));
 const id=i.pipe.slice(8),name='session-checkpoint-'+id+'.json';
 const cp=read(loc.control,name);
 const {schema,kind,pipe,pid:owner,phase,sequence,activationAllowed,...binding}=cp;
 const checkpointDigest=digests.at(-1);
 read(loc.control,name+'.reserve');
 requireMatch(digests.at(-1)===checkpointDigest&&schema===1&&kind==='windows-desktop-session-checkpoint'&&
  owner===pid&&pipe===i.pipe&&phase==='busy'&&activationAllowed===false&&Number.isSafeInteger(sequence)&&sequence>=2&&
  !Object.hasOwn(cp,'checkout')&&binding.version===version&&binding.project===project&&binding.runtime===loc.runtime&&
  binding.selectionDigest===digests[1]&&binding.releaseDigest===sel.digest&&binding.serverDigest===sel.serverDigest,'CHECKPOINT');
 const diag=read(loc.control,'session-diagnostic-'+id+'-activity-failed.json');
 requireMatch(diag.schema===1&&diag.kind==='windows-desktop-session-diagnostic'&&diag.pid===pid&&diag.pipe===pipe&&
  diag.sequence===sequence&&diag.checkpointDigest===checkpointDigest&&diag.phase==='busy'&&diag.reason==='activity-failed'&&
  diag.category==='request'&&diag.backgroundStage==null&&diag.active===1&&diag.fault===true&&
  same(diag.activeByCategory,{startup:0,database:0,request:1,background:0,unspecified:0})&&
  same(diag.request,{method:'POST',route:'/api/admin/cloud-account/:action',finished:false,statusCode:200})&&
  diag.startupAllowed===false&&diag.recoveryAllowed===false&&diag.automaticReplayAllowed===false&&
  Math.abs(lstatSync(files.at(-1)).mtimeMs-at)<=2000,'REQUEST');
 assertNoConflict(loc,id,incidentDigest);
 requireMatch(files.every((f,j)=>readCaseFile(f).digest===digests[j]),'CHANGED');
 if(preStop)return Object.freeze({state:'request-matched-for-stop-only',startupAllowed:false,recoveryAllowed:false});
 return {binding,digests,drainedAt};
}
