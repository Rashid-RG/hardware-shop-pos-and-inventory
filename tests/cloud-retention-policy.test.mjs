import test from 'node:test';
import assert from 'node:assert/strict';
import {planCloudRetention} from '../scripts/cloud-retention-policy.mjs';
const now=Date.parse('2026-12-09T12:00:00.000Z'),DAY=86400000;
const stem=(t,i=1)=>'ars-hardware_pos_ars-'+new Date(t).toISOString().replace(/[-:]/g,'').replace('T','-').replace('.','-').replace('Z','')+'-'+i.toString(16).padStart(32,'0')+'-v2-with-uploads';
const item=(t,i)=>{const s=stem(t,i),verifiedAt=new Date(t+1000).toISOString();return {stem:s,history:{attemptId:'12345678-1234-4123-8123-'+i.toString(16).padStart(12,'0'),archive:s+'.dump',attemptedAt:new Date(t).toISOString(),verifiedAt,finishedAt:verifiedAt,phase:'verified'}};};
const fixture=()=>Array.from({length:400},(_,i)=>item(now-(i+1)*DAY,i+1));
const plan=(items,extra={})=>planCloudRetention({sets:items.map(x=>x.stem),history:items.map(x=>x.history),now,...extra});
test('retains seven latest full backups plus 30 daily, 12 weekly and 12 monthly recovery points',()=>{
 const items=fixture(),p=plan(items);
 assert.equal(p.deletionAuthorized,false);assert.equal(p.verifiedFullSets,400);
 for(const [reason,count] of [['latest-seven',7],['daily-30',29],['weekly-12',12],['monthly-12',12]])assert.equal(p.entries.filter(e=>e.reasons.includes(reason)).length,count,reason);
 assert.ok(p.reviewCandidates>0);
 assert.ok(p.entries.slice(0,7).every(e=>e.decision==='retain'));
 assert.ok(p.entries.every(e=>e.members.length===6));
});
test('never expires failed, unknown, legacy, ambiguous or explicitly protected recovery copies',()=>{
 const items=fixture(),old=items.at(-1),failed=items.at(-2),tie=item(now-400*DAY,999);
 const sets=[...items.map(x=>x.stem),tie.stem,'ars-old-with-uploads','ars-legacy-database-only'];
 const history=[...items.map(x=>x.history),tie.history,{...failed.history,attemptId:'12345678-1234-4123-8123-000000001234',phase:'upload-failed'}];
 const p=planCloudRetention({sets,history,protectedStems:[items.at(-3).stem],now});
 for(const s of [old.stem,failed.stem,tie.stem,items.at(-3).stem,'ars-old-with-uploads','ars-legacy-database-only'])assert.equal(p.entries.find(e=>e.stem===s).decision,'retain',s);
 assert.equal(planCloudRetention({sets,history,now,recoveryActive:true}).reviewCandidates,0);
 assert.equal(plan(items.slice(0,6)).reviewCandidates,0);
 assert.throws(()=>planCloudRetention({sets:[sets[0],sets[0]],history,now}),/Ambiguous/);
 assert.throws(()=>planCloudRetention({sets,history:[history[0],history[0]],now}),/Ambiguous/);
});
test('capture time, not delayed upload date, determines recovery retention',()=>{
 const items=fixture(),old=items.at(-1);old.history.verifiedAt=old.history.finishedAt=new Date(now).toISOString();
 assert.equal(plan(items).entries.find(e=>e.stem===old.stem).decision,'review-expiry');
 const future=item(now+DAY,999);const p=plan([...items,future]);
 assert.equal(p.entries.find(e=>e.stem===future.stem).decision,'retain');
});
