// Non-authorizing local evidence. Never grants restart, recovery or billing.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const unknown=()=>({activity:'unsettled-or-unknown'});
const validIdle=r=>{
 if(r?.activity!=='idle-observed'||!hex(r.checkpointDigest)||!Number.isSafeInteger(r.sequence)||r.sequence<2||typeof r.checkpointSnapshot!=='string'||r.checkpointSnapshot.length<1||r.checkpointSnapshot.length>87384)return false;
 try{
  const raw=Buffer.from(r.checkpointSnapshot,'base64');
  if(raw.length>65536||raw.toString('base64')!==r.checkpointSnapshot||createHash('sha256').update(raw).digest('hex')!==r.checkpointDigest)return false;
  const p=JSON.parse(raw.toString('utf8'));
  return p?.schema===1&&p.kind==='windows-desktop-session-checkpoint'&&p.phase==='idle'&&p.activationAllowed===false&&p.sequence===r.sequence&&Number.isSafeInteger(p.pid)&&p.pid>0&&typeof p.pipe==='string'&&/^ars-pos-[a-f0-9]{32}$/.test(p.pipe);
 }catch{return false;}
};
export function classifyWriterLossObservation(checkpoint,conditions){
 if(conditions?.eligible!==true||!checkpoint)return unknown();
 try{
  const r=checkpoint.observeBeforeWriterLoss();
  if(validIdle(r))return {activity:r.activity,checkpointDigest:r.checkpointDigest,sequence:r.sequence,checkpointSnapshot:r.checkpointSnapshot};
 }catch{}
 return unknown();
}
function incident(root,pid){
 const saved=readDesktopEvidence(path.join(root,'.ars-writer-loss.json'),8192);
 const data=parseDesktopEvidence(saved);
 if(data?.schema!==1||data.pid!==pid||data.reason!=='writer-lease-lost'||data.reconciliationRequired!==true)throw Error('Observation does not match writer incident.');
 return saved;
}
export function retainWriterLossObservation(root,pid,observation){
 if(!path.isAbsolute(root)||!Number.isSafeInteger(pid)||pid<1)throw Error('Invalid observation identity.');
 const saved=incident(root,pid);
 const activity=validIdle(observation)&&JSON.parse(Buffer.from(observation.checkpointSnapshot,'base64').toString('utf8')).pid===pid?{activity:observation.activity,checkpointDigest:observation.checkpointDigest,sequence:observation.sequence,checkpointSnapshot:observation.checkpointSnapshot}:unknown();
 const p=path.join(root,'writer-loss-observation-'+saved.digest+'.json');
 const record={schema:1,kind:'writer-loss-activity-observation',pid,incidentDigest:saved.digest,...activity,startupAllowed:false,recoveryAllowed:false};
 const fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 if(incident(root,pid).digest!==saved.digest)throw Error('Writer incident changed.');
 return record;
}
export function readWriterLossObservation(root){
 const fallback={...unknown(),startupAllowed:false,recoveryAllowed:false};
 try{
  if(!path.isAbsolute(root))return fallback;
  const saved=readDesktopEvidence(path.join(root,'.ars-writer-loss.json'),8192);
  const marker=parseDesktopEvidence(saved);
  if(marker?.reason!=='writer-lease-lost'||marker.schema!==1||marker.reconciliationRequired!==true||!Number.isSafeInteger(marker.pid)||marker.pid<1)return fallback;
  const r=parseDesktopEvidence(readDesktopEvidence(path.join(root,'writer-loss-observation-'+saved.digest+'.json'),98304));
  if(r?.schema!==1||r.kind!=='writer-loss-activity-observation'||r.pid!==marker.pid||r.incidentDigest!==saved.digest||r.startupAllowed!==false||r.recoveryAllowed!==false||incident(root,marker.pid).digest!==saved.digest)return fallback;
  if(validIdle(r)&&JSON.parse(Buffer.from(r.checkpointSnapshot,'base64').toString('utf8')).pid===marker.pid)return {activity:'idle-observed',startupAllowed:false,recoveryAllowed:false};
 }catch{}
 return fallback;
}

// Display only. An idle diagnostic from an exception is not writer-loss
// evidence. Never pass this result into the idle handoff or restart checks.
export function idleExceptionReported(root,expectedDigest){
 try{
  if(!path.isAbsolute(root)||path.basename(root)!=='runtime'||!hex(expectedDigest))return false;
  const control=path.join(path.dirname(root),'desktop-control');
  const seen=new Map();
  const read=p=>{
   const file=readDesktopEvidence(p);
   seen.set(p,file.digest);
   return parseDesktopEvidence(file);
  };
  const marker=path.join(root,'.ars-writer-loss.json');
  const m=read(marker);
  if(seen.get(marker)!==expectedDigest||m.schema!==1||m.reason!=='interrupted-write'||m.reconciliationRequired!==true||
     !Number.isSafeInteger(m.pid)||m.pid<=0||!Number.isFinite(Date.parse(m.recordedAt)))return false;
  const drain=read(path.join(root,'.ars-writer-drain.json'));
  if(drain.schema!==1||drain.kind!=='incident-session-drained'||drain.incidentDigest!==expectedDigest||
     drain.pid!==m.pid||drain.writerSessionClosed!==true||drain.poolDrained!==true||
     drain.startupAllowed!==false||drain.recoveryAllowed!==false)return false;
  const hasIntent=()=>fs.readdirSync(control).some(name=>/^commit-intent-/i.test(name));
  if(hasIntent())return false;
  const instance=read(path.join(control,'instance.json'));
  if(instance.schema!==1||instance.pid!==m.pid||!/^ars-pos-[a-f0-9]{32}$/.test(instance.pipe))return false;
  const suffix=instance.pipe.slice(8);
  const c=read(path.join(control,'session-checkpoint-'+suffix+'.json'));
  const d=read(path.join(control,'session-diagnostic-'+suffix+'-uncaught-exception.json'));
  if(c.schema!==1||c.kind!=='windows-desktop-session-checkpoint'||c.pid!==m.pid||c.pipe!==instance.pipe||
     c.phase!=='busy'||c.activationAllowed!==false||!Number.isSafeInteger(c.sequence)||c.sequence<3||
     d.schema!==1||d.kind!=='windows-desktop-session-diagnostic'||d.pid!==m.pid||d.pipe!==c.pipe||
     d.reason!=='uncaught-exception'||d.category!=='unspecified'||d.phase!=='idle'||d.sequence!==c.sequence-1||
     d.fault!==false||d.active!==0||d.backgroundStage!=null||d.startupAllowed!==false||
     d.recoveryAllowed!==false||d.automaticReplayAllowed!==false)return false;
  const categories=['startup','database','request','background','unspecified'];
  if(Object.keys(d.activeByCategory).length!==categories.length||categories.some(k=>d.activeByCategory[k]!==0))return false;
  const idle=JSON.stringify({...c,sequence:d.sequence,phase:'idle'})+'\n';
  if(createHash('sha256').update(idle).digest('hex')!==d.checkpointDigest)return false;
  for(const [p,digest] of seen)if(readDesktopEvidence(p).digest!==digest)return false;
  return !hasIntent();
 }catch{return false;}
}
