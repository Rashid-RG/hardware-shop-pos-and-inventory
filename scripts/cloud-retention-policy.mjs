// Conservative, read-only cloud retention policy. No rclone delete, purge,
// trash, or restore operation belongs in this module. Local verified upload
// history is required; remote names alone never authorize expiry.
import {managedArchiveCaptureTime} from './installed-cloud-backup-policy.mjs';
import {recoveryMembers} from './cloud-recovery-download.mjs';
const DAY=86400000;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x?Date.parse(x):NaN;
const week=t=>{const d=new Date(t),day=(d.getUTCDay()+6)%7;return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-day)).toISOString().slice(0,10);};
const month=t=>new Date(t).toISOString().slice(0,7);
const day=t=>new Date(t).toISOString().slice(0,10);
export function planCloudRetention({sets,history,protectedStems=[],now=Date.now(),recoveryActive=false}={}){
 if(!Array.isArray(sets)||!Array.isArray(history)||!Array.isArray(protectedStems)||!Number.isSafeInteger(now)||now<0||now>8640000000000000||sets.length>10000||history.length>50000||typeof recoveryActive!=='boolean')throw Error('Bound cloud retention inventory required.');
 const unique=new Map(),attempts=new Set(),unverified=new Set(),verified=new Map();
 for(const s of sets){
  if(typeof s!=='string'||s.length>160||unique.has(s))throw Error('Ambiguous cloud retention inventory.');
  const members=recoveryMembers(s);
  unique.set(s,{stem:s,members,time:managedArchiveCaptureTime(s+'.dump'),reasons:new Set()});
 }
 for(const h of history){
  if(!h||!uuid(h.attemptId)||attempts.has(h.attemptId))throw Error('Ambiguous cloud backup history.');
  attempts.add(h.attemptId);
  if(h.archive===undefined)continue;
  if(typeof h.archive!=='string'||!h.archive.endsWith('.dump'))throw Error('Invalid cloud history archive.');
  const stem=h.archive.slice(0,-5);
  if(!unique.has(stem))continue;
  const a=stamp(h.attemptedAt),v=stamp(h.verifiedAt),f=stamp(h.finishedAt),capture=unique.get(stem).time;
  if(h.phase!=='verified'||capture===null||!Number.isFinite(a)||!Number.isFinite(v)||v!==f||capture>v||a>v||v>now){unverified.add(stem);continue;}
  verified.set(stem,Math.max(verified.get(stem)??0,v));
 }
 const explicit=new Set(protectedStems);
 if([...explicit].some(s=>typeof s!=='string'))throw Error('Invalid protected recovery inventory.');
 const dated=[];
 for(const s of unique.values()){
  if(recoveryActive)s.reasons.add('active-recovery');
  if(explicit.has(s.stem))s.reasons.add('explicit-protection');
  if(s.time===null||s.time>now)s.reasons.add('unknown-capture');
  if(!verified.has(s.stem)||unverified.has(s.stem))s.reasons.add('unverified-or-failed');
  if(!s.stem.endsWith('-with-uploads')||!s.stem.includes('-v2-'))s.reasons.add('legacy-or-incomplete-format');
  if(!s.reasons.has('unknown-capture')&&!s.reasons.has('unverified-or-failed')&&!s.reasons.has('legacy-or-incomplete-format'))dated.push(s);
 }
 dated.sort((a,b)=>b.time-a.time||a.stem.localeCompare(b.stem));
 // Preserve every member of a same-time group: no arbitrary tie-breaking
 // can turn two concurrent host backups into a deletion decision.
 const groups=new Map();
 for(const s of dated){if(!groups.has(s.time))groups.set(s.time,[]);groups.get(s.time).push(s);}
 for(const group of groups.values())if(group.length>1)for(const s of group)s.reasons.add('ambiguous-capture');
 for(const s of dated.slice(0,7))s.reasons.add('latest-seven');
 const daily=new Set(),weekly=new Set(),monthly=new Set();
 const nowDate=new Date(now),dayStart=Date.UTC(nowDate.getUTCFullYear(),nowDate.getUTCMonth(),nowDate.getUTCDate());
 const monthStart=Date.UTC(nowDate.getUTCFullYear(),nowDate.getUTCMonth()-11,1);
 const weekStart=Date.parse(week(now)+'T00:00:00.000Z')-11*7*DAY;
 for(const s of dated){
  const d=day(s.time),w=week(s.time),m=month(s.time);
  if(s.time>=dayStart-29*DAY&&!daily.has(d)){daily.add(d);s.reasons.add('daily-30');}
  if(s.time>=weekStart&&!weekly.has(w)){weekly.add(w);s.reasons.add('weekly-12');}
  if(s.time>=monthStart&&!monthly.has(m)){monthly.add(m);s.reasons.add('monthly-12');}
 }
 if(dated.length<7)for(const s of unique.values())s.reasons.add('insufficient-verified-full-backups');
 const entries=[...unique.values()].sort((a,b)=>(b.time??-1)-(a.time??-1)||a.stem.localeCompare(b.stem)).map(s=>Object.freeze({stem:s.stem,capturedAt:s.time===null?null:new Date(s.time).toISOString(),members:Object.freeze(s.members),decision:s.reasons.size?'retain':'review-expiry',reasons:Object.freeze([...s.reasons])}));
 return Object.freeze({schema:1,kind:'cloud-retention-review',entries:Object.freeze(entries),verifiedFullSets:dated.length,reviewCandidates:entries.filter(e=>e.decision==='review-expiry').length,deletionAuthorized:false});
}
