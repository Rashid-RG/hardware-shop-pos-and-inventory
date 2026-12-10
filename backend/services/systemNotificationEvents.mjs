// Fixed, owner-only system events. No request body, file path, secret,
// customer detail, provider error or arbitrary message is accepted.
import {createHash} from 'node:crypto';
const dayValid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const versionValid=v=>typeof v==='string'&&/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v);
const dayOf=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
const validTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t));
export const systemScope='owner-system';
export function systemEventSource(event){
 if(!event||!dayValid(event.day))throw Error('Invalid system notification day.');
 const {kind,day,version}=event;
 if(['local-backup-verified','local-backup-failed','cloud-backup-verified','cloud-backup-review','password-recovery-completed'].includes(kind)){
  if(Object.keys(event).some(k=>!['kind','day'].includes(k)))throw Error('Unexpected system notification detail.');
  return 'system:'+createHash('sha256').update(JSON.stringify([kind,day])).digest('hex');
 }
 if(['update-available','update-download-failed','update-stage-failed','update-build-failed','update-backup-failed'].includes(kind)&&versionValid(version)&&Object.keys(event).every(k=>['kind','day','version'].includes(k))){
  return 'system:'+createHash('sha256').update(JSON.stringify([kind,version])).digest('hex');
 }
 throw Error('Invalid system notification event.');
}
export function observedSystemEvents({day,local,cloud,cloudScheduled,update,download}){
 if(!dayValid(day))throw Error('Invalid system notification day.');
 const events=[];
 const add=(kind,version)=>events.push({kind,day,...(version?{version}:{})});
 if(local?.day===day){
  if(local.phase==='verified'&&local.includesUploads===true&&validTime(local.verifiedAt)&&dayOf(local.verifiedAt)===day)add('local-backup-verified');
  else if(local.phase==='failed')add('local-backup-failed');
 }
 if(cloudScheduled===true&&cloud&&!cloud.lockPresent){
  if(cloud.health==='verified'&&!cloud.verificationOverdue&&validTime(cloud.lastVerifiedAt)&&dayOf(cloud.lastVerifiedAt)===day)add('cloud-backup-verified');
  else if(['local-failed','upload-failed','recording-failed','verification-overdue','interrupted-or-unconfirmed','status-unreadable'].includes(cloud.health))add('cloud-backup-review');
 }
 if(update?.state==='available'&&update.checking===false&&versionValid(update.version)&&validTime(update.checkedAt)&&dayOf(update.checkedAt)===day)add('update-available',update.version);
 const failures={failed:'update-download-failed','stage-failed':'update-stage-failed','build-failed':'update-build-failed','backup-failed':'update-backup-failed'};
 if(Object.hasOwn(failures,download?.phase)&&versionValid(download.version))add(failures[download.phase],download.version);
 return events;
}
