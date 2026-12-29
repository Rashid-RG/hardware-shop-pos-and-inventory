import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {completeShopSnapshot,createDesktopReadinessMonitor} from '../scripts/desktop-connection-presentation.mjs';

const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',operationalReady:true,businessTrafficAllowed:true,processId:7,buildVersion:'fixture'};
const hold={ok:false,status:'degraded',database:'recovery-required'};
const offline={ok:false,status:'unavailable'};
function fixture(){
 const h={now:100,applied:0,loads:0,states:[],responses:[offline],signals:[],events:[]};
 h.monitor=createDesktopReadinessMonitor({
  read:async signal=>{
   h.events.push('check');
   const body=await h.responses.shift();
   return {ok:body.ok,json:async()=>body};
  },
  now:()=>h.now,
  show:s=>h.states.push(s),
  reloadShop:async signal=>{
   h.events.push('load');
   h.signals.push(signal);
   h.loads++;
   if(h.load)return h.load(signal);
   return ()=>{h.events.push('apply');h.applied++;return true;};
  }
 });
 return h;
}
test('one click joins in-flight checks, loads once and verifies again before applying',async()=>{
 const h=fixture();
 await h.monitor.tick();
 h.responses.push(ready,ready,ready);
 const first=h.monitor.recover();
 await h.monitor.recover();
 await first;
 assert.deepEqual(h.events,['check','check','check','load','check','apply']);
 assert.deepEqual(h.states,['unavailable','checking','restoring','ready']);
 await h.monitor.recover();
 assert.equal(h.loads,1);
});
test('a process change, held writer or lost connection after loading never releases billing',async()=>{
 for(const reply of [hold,offline,{...ready,processId:8},{...ready,buildVersion:'changed'},{...ready,operationalReady:false}]){
  const h=fixture();
  await h.monitor.tick();
  h.responses.push(ready,ready,reply);
  await h.monitor.recover();
  assert.equal(h.applied,0);
  assert.ok(!h.states.includes('ready'));
  if(reply===hold){
   assert.equal(h.states.at(-1),'recovery-required');
   await h.monitor.recover();
   assert.equal(h.events.length,5);
  }
 }
});
test('no manual recovery for an incident, automatic review or protected startup',async()=>{
 for(const reply of [hold,{...hold,automaticIdleReviewInProgress:true},{status:'maintenance'}]){
  const h=fixture();
  h.responses=[reply];
  await h.monitor.tick();
  await h.monitor.recover();
  assert.equal(h.loads,0);
  assert.deepEqual(h.events,['check']);
 }
});
test('a new suspend, session disposal or buffered wake result discards pending records',async()=>{
 for(const action of ['suspend','dispose','gap','backwards']){
  const h=fixture();
  await h.monitor.tick();
  let done,seen;
  const started=new Promise(resolve=>{seen=resolve;});
  h.load=()=>new Promise(resolve=>{done=resolve;seen();});
  h.responses.push(ready,ready,ready);
  const pending=h.monitor.recover();
  await started;
  if(action==='gap')h.now+=9000;
  else if(action==='backwards')h.now--;
  else {h.monitor[action]();assert.ok(h.signals[0].aborted);}
  done(()=>{h.applied++;return true;});
  await pending;
  assert.equal(h.applied,0);
  assert.ok(!h.states.includes('ready'));
 }
});
test('incomplete and superseded reads remain paused and can be retried in one click',async()=>{
 for(const load of [()=>undefined,()=>{throw Error();},()=>()=>false]){
  const h=fixture();
  await h.monitor.tick();
  h.load=load;
  h.responses.push(ready,ready,ready);
  await h.monitor.recover();
  assert.equal(h.states.at(-1),'refresh-failed');
  h.load=null;
  h.responses=[ready,ready,ready];
  await h.monitor.recover();
  assert.equal(h.applied,1);
  assert.equal(h.states.at(-1),'ready');
 }
});
test('require every normalized collection for the same shop, allowing genuinely empty sets',()=>{
 const keys='products suppliers customers employees transactions purchaseOrders stockLogs activityLogs manualExpenses supplierPayments quotations cashShifts customerCreditPayments invoicePrintLogs'.split(' ');
 const data={_meta:{activeShopId:'a',sourceOfTruth:'normalized'},...Object.fromEntries(keys.map(k=>[k,[]]))};
 assert.ok(completeShopSnapshot(data,'a'));
 assert.equal(completeShopSnapshot(data,'b'),false);
 assert.equal(completeShopSnapshot({...data,_meta:{activeShopId:'a'}},'a'),false);
 for(const k of keys){
  assert.ok(completeShopSnapshot({...data,[k]:[{shopId:'a'}]},'a'));
  for(const v of [undefined,null,{},[{shopId:'b'}]])assert.equal(completeShopSnapshot({...data,[k]:v},'a'),false);
 }
});
test('Windows allows one ordinary startup retry only after no incident, never on dialog open',()=>{
 const read=name=>readFileSync(new URL('../scripts/'+name+'.ps1',import.meta.url),'utf8').replaceAll('\r','');
 const ui=read('show-windows-recovery-center'),launch=read('start-local');
 assert.equal(ui.split('$retryShop.Visible=$true').length,2);
 assert.match(ui,/if \(\$checkInApp\) \{[^}]*if \(\$OfferNormalRetry -and -not \$FromBillingHold\) \{[^}]*\$retryShop.Visible=\$true/);
 assert.doesNotMatch(ui,/\$retryShop.PerformClick|start-local\.ps1/);
 assert.match(ui,/\$Data.state -ceq 'no-incident-record'/);
 assert.match(ui,/An independent reviewer must compare sales, payments, stock and the backup/);
 const handler=launch.slice(launch.indexOf('function Show-ArsStartupHold'),launch.indexOf('if ($InterruptedReadinessPreparationDigest -and'));
 assert.match(handler,/if \(\$NormalRetry -or \$RecoveryAuthorizationDigest[^)]+\) \{[^}]*return/);
 assert.match(handler,/\$choice.Count -eq 1 .* -ceq 'retry-normal-start'/);
 assert.match(handler,/'start-local.ps1'\) -DesktopLaunch -NormalRetry\n/);
 assert.doesNotMatch(handler,/Remove-Item|Move-Item|Start-Process/);
});

test('a new server between healthy polls pauses and refreshes once before returning to ready',async()=>{
 for(const next of [{...ready,processId:8},{...ready,buildVersion:'new'}]){
  const h=fixture();
  h.responses=[ready,ready,next,next,next];
  await h.monitor.tick();
  const cycle=async()=>{
   for(let i=0;i<8;i++){h.now+=2000;await h.monitor.tick();}
  };
  await cycle();
  assert.equal(h.loads,0);
  await cycle();
  assert.deepEqual(h.states,['ready','ready','checking','restoring','ready']);
  assert.deepEqual(h.events,['check','check','check','load','check','apply']);
  await cycle();
  assert.equal(h.loads,1);
  assert.equal(h.applied,1);
  assert.equal(h.states.at(-1),'ready');
 }
});
test('a hold during a fast restart discards the staged shop and blocks manual retry',async()=>{
 const h=fixture();
 h.responses=[ready,{...ready,processId:8},hold];
 await h.monitor.tick();
 await h.monitor.tick(true);
 assert.equal(h.states.at(-1),'recovery-required');
 await h.monitor.recover();
 assert.deepEqual(h.events,['check','check','load','check']);
 assert.equal(h.applied,0);
});
test('HTTP 200 with closed business traffic at final verification stays protected until automatic refresh',async()=>{
 const h=fixture();
 await h.monitor.tick();
 h.responses.push(ready,ready,{...ready,operationalReady:false,businessTrafficAllowed:false});
 await h.monitor.recover();
 assert.equal(h.states.at(-1),'protected');
 assert.equal(h.applied,0);
 await h.monitor.recover();
 assert.deepEqual(h.events,['check','check','check','load','check']);
 h.responses.push(ready,ready);
 h.now+=2000;
 await h.monitor.tick();
 assert.equal(h.applied,1);
 assert.equal(h.states.at(-1),'ready');
});

test('missed Windows wake notification confirms readiness before fetching shop data',async()=>{
 for(const drift of [60000,-1000]){
  const h=fixture();
  h.responses=[ready,ready,hold];
  await h.monitor.tick();
  h.now+=drift;
  await h.monitor.tick();
  assert.equal(h.states.at(-1),'recovery-required');
  assert.equal(h.loads,0);
  h.responses.push(ready,ready);
  h.now+=5000;await h.monitor.tick();
  assert.equal(h.applied,1);
  assert.equal(h.states.at(-1),'ready');
 }
});
test('a stall during the final check discards the snapshot and recovers without manual input',async()=>{
 const h=fixture();
 let finish;
 const stale=new Promise(resolve=>{finish=resolve;});
 h.responses=[offline,ready,stale,ready,ready,ready];
 await h.monitor.tick();
 h.now+=2000;const old=h.monitor.tick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.loads,1);
 h.now+=9000;await h.monitor.tick();
 assert.equal(h.signals[0].aborted,true);
 assert.equal(h.applied,1);
 finish(ready);await old;
 assert.deepEqual(h.events.slice(-5),['check','check','load','check','apply']);
 assert.equal(h.applied,1);
});
