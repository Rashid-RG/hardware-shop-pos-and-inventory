import test from 'node:test';
import assert from 'node:assert/strict';
import {createCustomerEmailPlanningStage,nextHeldStatementCustomer} from '../backend/services/customerEmailPlanningStage.mjs';
function fixture(){
 let allowed=true,day='2026-12-10';const calls=[];
 const tick=createCustomerEmailPlanningStage({allowed:()=>allowed,shops:async()=>['b','a','a'],readDay:async()=>day,planReminders:async s=>calls.push('reminders:'+s),nextStatement:async(s,c)=>c===null?'c1':c==='c1'?'c2':null,planStatement:async(s,c)=>calls.push(s+':'+c)});
 return {tick,calls,pause:()=>{allowed=false;},resume:()=>{allowed=true;},nextDay:()=>{day='2026-12-11';}};
}
test('held planning rotates shops, prepares reminders once daily, and bounds statement work',async()=>{
 const f=fixture();f.pause();assert.equal(await f.tick(),'paused');assert.deepEqual(f.calls,[]);f.resume();
 for(let i=0;i<8;i++)await f.tick();
 assert.deepEqual(f.calls,['reminders:a','a:c1','reminders:b','b:c1','a:c2','b:c2']);
 f.nextDay();await f.tick();assert.deepEqual(f.calls.slice(-2),['reminders:a','a:c1']);
});
test('unreconciled statement does not starve the following customer; concurrent tick pauses',async()=>{
 let unblock;const calls=[];
 const tick=createCustomerEmailPlanningStage({allowed:()=>true,shops:async()=>['s'],readDay:async()=>'2026-12-10',planReminders:async()=>{},nextStatement:async(s,c)=>c===null?'bad':c==='bad'?'good':null,planStatement:async(s,c)=>{calls.push(c);if(c==='bad'){await new Promise(r=>{unblock=r;});throw Error('review');}}});
 const first=tick();while(!unblock)await Promise.resolve();assert.equal(await tick(),'paused');unblock();assert.equal(await first,'review-required');assert.equal(await tick(),'planned');assert.deepEqual(calls,['bad','good']);
});
test('statement selection is scoped, current-month only, verified and limited to one',async()=>{
 let q,args;const db={async query(sql,a){q=sql;args=a;return {rows:[{customer_id:'c'}]};}};
 assert.equal(await nextHeldStatementCustomer(db,'s',null,'2026-12-10'),'c');
 assert.deepEqual(args,['s',null,'2026-12-10']);assert.match(q,/verified_at IS NOT NULL/);assert.match(q,/NOT EXISTS/);assert.match(q,/LIMIT 1/);
});
