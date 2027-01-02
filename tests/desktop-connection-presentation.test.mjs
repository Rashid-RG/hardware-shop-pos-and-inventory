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
 for(const scenario of ['normal','paused','resumed','uncertain','invalidDiscount']){
  let submitted=0,confirm,warning='';
  const deps={
   wholesaleMetaDraft:{},minimumLines:[],paperEntry:()=>undefined,reportDay:()=>'',billingMode:undefined,walkIn:false,retail:false,tender:{paid:10,change:0},tenderError:'',pricingIssue:()=>'',reviewIssue:scenario==='invalidDiscount'?'Invalid discount':'',
   billingPaused:scenario==='paused',pauseGeneration:{current:0},cart:[{}],isSubmitting:false,
   checkoutUncertain:scenario==='uncertain',checkoutLock:{current:false},draftCanCheckout:true,
   prepareCheckout:async()=>({revision:'test'}),savedAction:{current:false},notify:{warning:text=>{warning=text;}},stockIssue:()=>null,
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
  if(scenario==='invalidDiscount')assert.equal(warning,'Invalid discount');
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

import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {readCheckoutReply} from '../src/utils/checkoutOutcome.mjs';

test('a buffered sale reply after a long sleep cannot trigger late printing before the timer runs',async t=>{
 const requestId='7cdc7b81-2420-4782-83ef-ce407cb09561';
 const body=JSON.stringify({requestId});
 let now=1000;
 t.mock.method(Date,'now',()=>now);
 for(const gap of [45000,3600000,-1000]){
  await assert.rejects(readCheckoutReply({ok:true,json:async()=>{
   now+=gap;
   return {id:'tx-'+requestId,invoiceNumber:'INV-1'};
  }},body),/overdue/);
 }
 const refusal=await readCheckoutReply({ok:false,json:async()=>({error:'Checking'})},body);
 assert.deepEqual(refusal,{ok:false,data:{error:'Checking'}});
});

test('receipt failures never retry checkout, repeat printing or report a saved invoice as failed',async()=>{
 const src=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
 const section=src.slice(src.indexOf('const submitCheckout=async'),src.indexOf('// Shortcuts share the ordinary UI controls'));
 // Include the real next-invoice helper when executing checkout outside React.
 const defaults=src.slice(src.indexOf('const emptyInvoiceMeta ='),src.indexOf('const [wholesaleMetaDraft,'));
 assert.ok(defaults.includes('const newInvoiceMeta ='));
 const body=stripTypeScriptTypes(defaults+section)+'\nsubmitCheckout';
 const request=JSON.stringify({requestId:'7cdc7b81-2420-4782-83ef-ce407cb09561'});
 const invoice={id:'tx-'+JSON.parse(request).requestId,invoiceNumber:'INV-1',total:100};
 for(const scenario of ['blocked','popup-error','print-error','audit-error','epson','qr','refresh','unconfirmed','buffered','late-headers','late-json','other-sale','normal','save-only','retry-save','retry-print']){
  const pendingPrint=!['save-only','retry-save'].includes(scenario);
  const delayed=scenario.startsWith('late-');
  const needsCheck=delayed||scenario==='buffered'||scenario==='unconfirmed'||scenario==='other-sale';
  let finish;
  const late=new Promise(resolve=>{finish=resolve;});
  let previews=0;
  const warnings=[],errors=[],sales=[],checkoutLock={current:false};
  let submitting=false,uncertain=false,receipt,prints=0,audits=0,removed=0;
  const resets=[];
  const deps={
   isAdminSeller:true,printerScope:'counter',preferredReceipt:(_scope,mode)=>mode==='retail'?'thermal':'a4',
   setWholesaleMetaDraft:meta=>resets.push(meta),
   readCheckoutReply:(pending,body)=>readCheckoutReply(pending,body,delayed?5:45000),
   defaultPrintFormat:'a4',pauseGeneration:{current:0},AbortSignal,checkoutLock,pendingPrint,billingPaused:false,epson:{target:scenario==='epson'},activeShopName:'TEST',draftKey:'draft',
   setCheckoutUncertain:v=>{uncertain=v;},setIsSubmitting:v=>{submitting=v;},setReceiptModel:v=>{receipt=v;},
   createPrintWindow:()=>{
    previews++;
    if(scenario==='popup-error')throw Error('popup denied');
    if(scenario==='blocked')return null;
    return {closed:false,close(){throw Error('window already closed');}};
   },
   authFetch:async(url,options)=>{
    if(url==='/api/transactions'){
     sales.push(options.body);
     if(scenario==='unconfirmed')throw Error('offline');
     assert.equal(options.method,'POST');
     assert.equal(options.signal,undefined);
     if(scenario==='late-headers')await late;
     return {ok:true,json:async()=>{
      if(scenario==='buffered')deps.pauseGeneration.current++;
      if(scenario==='late-json')await late;
      return scenario==='other-sale'?{...invoice,id:'tx-other'}:invoice;
     }};
    }
    if(url!=='/api/qr/generate-invoice'||scenario==='qr')throw Error('QR unavailable');
    return {ok:true,json:async()=>({qrData:'qr'})};
   },
   sessionStorage:{removeItem:()=>removed++},blankCheque:()=>({}),resetMixed:()=>{},refreshSavedInvoice:async()=>{},
   loadInvoicePrintHistory:async()=>{},notify:{warning:m=>warnings.push(m),error:m=>errors.push(m),success:()=>{}},
   logInvoicePrint:async()=>{
    audits++;
    if(['audit-error','epson'].includes(scenario))throw Error('unconfirmed print');
    return {printLog:{copyType:'Original Copy'},printSummary:{}};
   },
   printReceiptInvoice:async()=>{prints++;if(scenario==='print-error')throw Error('preview failed');},
   onRefreshDb:()=>{if(scenario==='refresh')throw Error('refresh failed');}
  };
  for(const [,key] of section.matchAll(/\b(set[A-Z]\w*)\(/g))deps[key]??=()=>{};
  const submit=runInNewContext(body,deps);
  if(scenario.startsWith('retry-'))await submit(request);
  else await submit(request,pendingPrint);
  // Finishing an old POST must never clear the draft or print a late copy.
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(previews,pendingPrint&&scenario!=='epson'?1:0,scenario);
  assert.equal(checkoutLock.current,false,scenario);
  assert.equal(submitting,false,scenario);
  assert.deepEqual(sales,[request],scenario);
  assert.equal(uncertain,needsCheck,scenario);
  assert.equal(removed,uncertain?0:1,scenario);
  assert.equal(receipt?.invoiceNumber,uncertain?undefined:'INV-1',scenario);
  assert.equal(resets.length,needsCheck?0:1,scenario);
  if(!needsCheck){
   assert.equal(resets[0].billingMode,'wholesale',scenario);
   assert.equal(resets[0].receiptFormat,'a4',scenario);
   assert.equal(resets[0].transportCharges,'',scenario);
  }
  assert.equal(errors.length,0,scenario);
  assert.equal(audits,!pendingPrint||needsCheck||['blocked','popup-error'].includes(scenario)?0:1,scenario);
  assert.equal(prints,['normal','qr','refresh','print-error','retry-print'].includes(scenario)?1:0,scenario);
  if(needsCheck)assert.match(warnings.join(' '),/Do not enter this sale again/i,scenario);
  else if(!pendingPrint||scenario==='retry-print')assert.deepEqual(warnings,[]);
  else if(!['normal','qr'].includes(scenario))assert.match(warnings.join(' '),/saved/i,scenario);
 }
});

test('a hung response body is replaced while timers run and cannot erase a newer hold',async()=>{
 let clock=1000,calls=0,finish,signal;
 const seen=[];
 const monitor=createDesktopReadinessMonitor({now:()=>clock,show:s=>seen.push(s),read:async current=>{
  if(++calls===1)return reply(ready);
  if(calls===2){
   signal=current;
   return {ok:true,json:()=>new Promise(resolve=>{finish=resolve;})};
  }
  return reply({database:'recovery-required'});
 }});
 await monitor.tick();
 const old=monitor.tick(true);
 for(let n=0;n<4;n++){clock+=2000;await monitor.tick();}
 assert.equal(signal.aborted,false);
 clock+=2000;await monitor.tick();
 assert.equal(signal.aborted,true);
 assert.deepEqual(seen,['ready','checking','recovery-required']);
 finish(ready);await old;
 assert.equal(calls,3);
 assert.equal(seen.at(-1),'recovery-required');
 monitor.dispose();
});

test('sign-in and checkout distinguish automatic waiting from administrator help',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const textFor=(start,variable,value)=>{
  const line=app.split('\n').find(row=>row.includes(start));
  assert.ok(line,start);
  const expression=line.slice(line.indexOf('{'+variable),line.indexOf('}'));
  return runInNewContext(expression.slice(1),{[variable]:value});
 };
 for(const [start,variable] of [["<p>{loginDatabaseStatus===",'loginDatabaseStatus'],['<span className="ml-2">{desktopConnection===','desktopConnection']]){
  const transient=textFor(start,variable,'checking');
  assert.match(transient,/Keep ARS open.*automatically/);
  assert.doesNotMatch(transient,/reinstall|support|Recovery Center|form/);
  assert.doesNotMatch(app,/Check connection|Check billing status/);
  const automatic=textFor(start,variable,'recovery-checking');
  assert.match(automatic,/Keep (ARS|the application) open/);
  assert.doesNotMatch(automatic,/Database Recovery Center|Copy support/);
  const help=textFor(start,variable,'recovery-required');
  assert.match(help,/Open Maintenance Center for recovery details/);
  assert.match(help,/No form is needed/);
 }
 assert.match(app,/disabled=\{!workspaceReady\|\|billingPaused\}[^>]*[\s\S]*?billingPaused \? 'Billing paused'/);
});

test('desktop sign-in observes a hold before credentials, ignores connection loss and resumes on fresh proof',async()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const begin=app.indexOf('const desktopSignIn='),end=app.indexOf('const handleLogin =',begin);
 assert.ok(begin>=0&&end>begin);
 let clock=0,status=null,timer,dispose,requests=0;
 const events=new Map();
 const eventTarget={addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k)};
 const responses=[{database:'recovery-required'},null,ready];
 const code=stripTypeScriptTypes(app.slice(begin,end));
 runInNewContext(code,{
  window:{...eventTarget,location:{hostname:'127.0.0.1'},setInterval:fn=>{timer=fn;return 1;},clearInterval:()=>{timer=null;}},
  document:{...eventTarget,visibilityState:'visible'},sessionToken:null,isLoggingIn:false,
  checkingLoginDatabase:false,loginDatabaseStatus:null,AbortSignal,
  setLoginDatabaseStatus:fn=>{status=fn(status);},useEffect:cb=>{dispose=cb();},
  createDesktopReadinessMonitor:options=>createDesktopReadinessMonitor({...options,now:()=>clock}),
  fetch:async(url,opts)=>{
   requests++;
   assert.equal(url,'/api/ready');assert.equal(opts.body,undefined);
   assert.equal(opts.method??'GET','GET');
   return reply(responses.shift());
  }
 });
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 await flush();assert.equal(status,'recovery-required');
 clock=6000;timer();await flush();assert.equal(status,'recovery-required');
 clock=6100;events.get('visibilitychange')();await flush();
 assert.equal(status,'ready');assert.equal(requests,3);
 // A short sleep is invisible to the eight-second clock-gap heuristic.
 events.get('ars-system-suspend')();
 assert.equal(status,'checking');
 clock+=500;
 events.get('focus')();await flush();
 assert.equal(requests,3);
 responses.push(ready,{database:'recovery-required'});
 events.get('ars-system-resume')();await flush();
 assert.equal(status,'recovery-required');assert.equal(requests,5);
 responses.push(ready,ready);
 events.get('ars-system-resume')();await flush();
 assert.equal(status,'ready');assert.equal(requests,7);
 dispose();assert.equal(events.size,0);assert.equal(timer,null);
});
