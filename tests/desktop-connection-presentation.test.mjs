import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopConnectionStatus} from '../scripts/desktop-connection-presentation.mjs';
const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',businessTrafficAllowed:true,operationalReady:true};
test('only verified operational readiness restores the healthy presentation',()=>{
 assert.equal(desktopConnectionStatus(true,ready),'ready');
 assert.equal(desktopConnectionStatus(true,ready,'recovery-required'),'ready');
 for(const key of Object.keys(ready))assert.notEqual(desktopConnectionStatus(true,{...ready,[key]:undefined}),'ready');
 assert.notEqual(desktopConnectionStatus(false,ready),'ready');
});
test('protected preflight readiness is not normal billing readiness',()=>{
 assert.equal(desktopConnectionStatus(true,{...ready,businessTrafficAllowed:false,operationalReady:false}),'protected');
 assert.equal(desktopConnectionStatus(false,{status:'maintenance'}),'protected');
});
test('temporary checks are distinguished from genuine recovery',()=>{
 assert.equal(desktopConnectionStatus(false,{database:'connection-checking'}),'checking');
 assert.equal(desktopConnectionStatus(false,{database:'recovery-required'}),'recovery-required');
 assert.equal(desktopConnectionStatus(false,null),'unavailable');
});
test('unknown or degraded results cannot erase known incident protection',()=>{
 for(const response of [null,{}, {database:'connection-checking'},{status:'maintenance'},{...ready,operationalReady:false}]){
  assert.equal(desktopConnectionStatus(false,response,'recovery-required'),'recovery-required');
 }
 assert.equal(desktopConnectionStatus(true,{...ready,businessTrafficAllowed:false},'recovery-required'),'recovery-required');
});

test('automatic outage review is a distinct protected presentation and never readiness',()=>{
 const reviewing={ok:false,status:'degraded',database:'recovery-required',automaticOutageReviewInProgress:true};
 assert.equal(desktopConnectionStatus(false,reviewing,'recovery-required'),'recovery-checking');
 assert.equal(desktopConnectionStatus(false,reviewing,'recovery-checking'),'recovery-checking');
 assert.equal(desktopConnectionStatus(false,{...reviewing,returnedDatabaseObservedAfterIdleOutage:true},'recovery-checking'),'recovery-required');
 assert.equal(desktopConnectionStatus(false,null,'recovery-checking'),'recovery-required');
 assert.equal(desktopConnectionStatus(false,{...reviewing,automaticOutageReviewInProgress:false},'recovery-checking'),'recovery-required');
 assert.equal(desktopConnectionStatus(true,ready,'recovery-checking'),'ready');
 assert.notEqual(desktopConnectionStatus(false,{...ready,automaticOutageReviewInProgress:true},'recovery-checking'),'ready');
});

import {createDesktopReadinessMonitor} from '../scripts/desktop-connection-presentation.mjs';
const reply=body=>({ok:body===ready,json:async()=>body});
const checking={database:'connection-checking'};
test('a wake cancels an old readiness request, polls quickly and requires a new proof',async()=>{
 let clock=0,resolveOld,oldSignal,calls=0;
 const seen=[];
 const monitor=createDesktopReadinessMonitor({now:()=>clock,show:s=>seen.push(s),read:async signal=>{
  calls++;
  if(calls===2){oldSignal=signal;return new Promise(resolve=>{resolveOld=resolve;});}
  return reply(calls===3?checking:ready);
 }});
 await monitor.tick();clock+=2000;await monitor.tick();
 assert.equal(calls,1);
 const old=monitor.tick(true);clock+=60000;await monitor.tick();
 assert.ok(oldSignal.aborted);
 resolveOld(reply(ready));await old;
 assert.deepEqual(seen,['ready','checking','checking']);
 clock+=2000;await monitor.tick();assert.equal(seen.at(-1),'ready');
 monitor.dispose();await monitor.tick(true);assert.equal(calls,4);
});
test('a pre-sleep ready response arriving before the timer triggers a fresh check',async()=>{
 let clock=5000,calls=0;
 const seen=[];
 const monitor=createDesktopReadinessMonitor({now:()=>clock,show:s=>seen.push(s),read:async()=>{
  if(++calls===1){clock+=3600000;return reply(ready);}
  return reply({database:'recovery-required'});
 }});
 await monitor.tick();
 assert.deepEqual(seen,['checking','recovery-required']);
 assert.equal(calls,2);
 clock+=60000;await monitor.tick();
 assert.deepEqual(seen,['checking','recovery-required','recovery-required']);
});
test('focus never duplicates a pending read and cleanup ignores late results',async()=>{
 let finish,calls=0;const seen=[];
 const monitor=createDesktopReadinessMonitor({show:s=>seen.push(s),read:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}});
 const current=monitor.tick(true);
 await monitor.tick(true);monitor.dispose();finish(reply(ready));await current;
 assert.equal(calls,1);assert.deepEqual(seen,[]);
});

test('a paid invoice confirmation cannot cross a billing pause, even after reconnect',async()=>{
 // Run the actual guard and confirmation up to request construction. Replace
 // all downstream persistence with a counter, never issue a real checkout.
 const source=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
 const begin=source.indexOf('const handleCheckout = async');
 const end=source.indexOf('const requestBody=JSON.stringify',begin);
 assert.ok(begin>=0&&end>begin);
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.match(app,/onPause:\(\)=>\{pauseGeneration\.current\+\+/);
 assert.match(app,/pauseGeneration=\{pauseGeneration\}/);
 for(const scenario of ['normal','paused','resumed','uncertain']){
  let submitted=0,confirm,warning='';
  const deps={
   billingPaused:scenario==='paused',pauseGeneration:{current:0},cart:[{}],isSubmitting:false,
   checkoutUncertain:scenario==='uncertain',checkoutLock:{current:false},draftCanCheckout:true,
   savedAction:{current:false},notify:{warning:text=>{warning=text;}},stockIssue:()=>null,
   selectedCustomer:{id:'shop'},customers:[{id:'shop',shopId:'branch'}],taxConfig:{activeShopId:'branch'},
   activeSalesReps:[{id:'rep'}],selectedSalesRepId:'rep',paymentMethod:'Cash',invalidCreditTerms:false,
   invalidMixed:false,directCheque:false,mixedCheckout:false,needsInvoiceAccount:true,
   selectedInvoiceAccount:{name:'Drawer'},invoiceAccountsLoading:false,total:10,formatMoney:String,
   confirmation:{ask:()=>new Promise(resolve=>{confirm=resolve;})},submit:()=>submitted++
  };
  const checkout=new Function(...Object.keys(deps),source.slice(begin,end)+'submit(); }; return handleCheckout;')(...Object.values(deps));
  const pending=checkout(false);
  if(scenario==='resumed'){
   // No intermediate React render. Both responses finish in the same turn.
   let now=1000,last;
   const monitor=createDesktopReadinessMonitor({now:()=>now,read:async()=>reply(ready),
    show:s=>{last=s;},onPause:()=>{deps.pauseGeneration.current++;}});
   await monitor.tick();
   now+=3600000;
   const resumed=monitor.tick();
   assert.equal(deps.pauseGeneration.current,1);
   await resumed;
   assert.equal(last,'ready');
   monitor.dispose();
  }
  assert.equal(!!confirm,scenario==='normal'||scenario==='resumed');
  confirm?.(true);
  await pending;
  assert.equal(submitted,scenario==='normal'?1:0);
  if(scenario==='resumed')assert.match(warning,/payment already received/);
 }
});

test('two stale replies yield to the normal timer without reopening checkout or hiding an incident',async()=>{
 for(const incident of [false,true]){
  let now=1000,calls=0;
  const seen=[];
  const monitor=createDesktopReadinessMonitor({now:()=>now,show:s=>seen.push(s),read:async()=>{
   if(++calls<=2){
    now+=3600000;
    return reply(incident&&calls===1?{database:'recovery-required'}:ready);
   }
   return reply(ready);
  }});
  await monitor.tick();
  assert.equal(calls,2);
  assert.equal(seen.at(-1),incident?'recovery-required':'checking');
  assert.ok(!seen.includes('ready'));
  now+=1999;await monitor.tick();assert.equal(calls,2);
  now++;await monitor.tick();assert.equal(calls,3);
  assert.equal(seen.at(-1),'ready');
  monitor.dispose();
 }
});

test('seven simulated idle days retain normal polling, survive nightly gaps and never overlap reads',async()=>{
 let now=1000,reads=0,pauses=0,active=0,status;
 const monitor=createDesktopReadinessMonitor({
  now:()=>now,show:s=>{status=s;},onPause:()=>pauses++,
  read:async()=>{assert.equal(++active,1);reads++;await Promise.resolve();active--;return reply(ready);}
 });
 for(let day=0;day<7;day++){
  const start=reads;
  for(let tick=0;tick<21600;tick++){
   await Promise.all([monitor.tick(),monitor.tick()]);
   assert.equal(status,'ready');
   now+=2000;
  }
  assert.equal(reads-start,2700);
  now+=12*3600000;
 }
 assert.equal(pauses,6);
 monitor.dispose();
 await monitor.tick(true);
 assert.equal(reads,18900);
});

test('local idle review stays paused and polls quickly until a fresh operational reply',async()=>{
 const progress={ok:false,status:'degraded',database:'recovery-required',automaticIdleReviewInProgress:true};
 assert.equal(desktopConnectionStatus(false,{...progress,automaticIdleReviewInProgress:'true'}),'recovery-required');
 assert.equal(desktopConnectionStatus(false,{...progress,returnedDatabaseObservedAfterIdleOutage:true}),'recovery-required');
 let clock=1000,calls=0;
 const seen=[];
 const monitor=createDesktopReadinessMonitor({now:()=>clock,read:async()=>reply(++calls===1?progress:ready),show:s=>seen.push(s)});
 await monitor.tick();
 clock+=1999;await monitor.tick();
 assert.deepEqual(seen,['recovery-checking']);
 clock++;await monitor.tick();
 assert.deepEqual(seen,['recovery-checking','ready']);
 monitor.dispose();
});

test('ordinary timer ticks cannot make an old ready reply current',async()=>{
 let clock=1000,calls=0,finish;
 const seen=[];
 const monitor=createDesktopReadinessMonitor({now:()=>clock,show:s=>seen.push(s),read:async()=>{
  if(++calls===1)return new Promise(resolve=>{finish=resolve;});
  return reply({database:'recovery-required'});
 }});
 const pending=monitor.tick();
 for(let n=0;n<5;n++){clock+=2000;await monitor.tick();}
 finish(reply(ready));await pending;
 assert.deepEqual(seen,['checking','recovery-required']);
 assert.equal(calls,2);
 monitor.dispose();
});
