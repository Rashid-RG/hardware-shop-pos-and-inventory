// Read-only presentation of the local readiness endpoint. No recovery authority.
export function desktopConnectionStatus(httpOk,body,previous='unknown'){
 if(httpOk===true&&body?.ok===true&&body.status==='ready'&&body.database==='reachable'&&body.sourceOfTruth==='normalized'&&body.businessTrafficAllowed===true&&body.operationalReady===true)return 'ready';
 // Only an explicit current degraded reply may report automatic review.
 // It remains a recovery hold; neither stale progress nor a failed poll can
 // clear an incident or authorize a transaction.
 if(httpOk===false&&body?.ok===false&&body.status==='degraded'&&body.database==='recovery-required'&&
    (body.automaticIdleReviewInProgress===true||body.automaticOutageReviewInProgress===true)&&
    body.returnedDatabaseObservedAfterIdleOutage!==true)return 'recovery-checking';
 if(body?.database==='recovery-required'||previous==='recovery-required'||previous==='recovery-checking')return 'recovery-required';
 if(body?.database==='connection-checking')return 'checking';
 if(body?.status==='maintenance'||(httpOk===true&&body?.businessTrafficAllowed===false))return 'protected';
 return 'unavailable';
}

// A reconnect must fetch the same shop, including legitimately empty collections.
// Never replace missing sections with empty arrays after an interrupted read.
export function completeShopSnapshot(data,shopId){
 const keys=['products','suppliers','customers','employees','transactions','purchaseOrders',
  'stockLogs','activityLogs','manualExpenses','supplierPayments','quotations','cashShifts',
  'customerCreditPayments','invoicePrintLogs'];
 return typeof shopId==='string'&&!!shopId&&data?._meta?.sourceOfTruth==='normalized'&&
  data._meta.activeShopId===shopId&&keys.every(key=>Array.isArray(data[key])&&
   data[key].every(row=>row?.shopId===shopId));
}

// Poll the local readiness endpoint. A response buffered during sleep
// cannot change the screen back to Ready. The server controls admission.
export function createDesktopReadinessMonitor({read,show,now=Date.now,onPause=()=>{},reloadShop=null}){
 let previous='unknown',pending=null,pendingSince=0,disposed=false,lastTick=now(),nextPoll=lastTick;
 let lastReadyServer=null;
 let suspendedAt=null,confirmWake=false,reloading=false;
 function recover(){
  // Join any active check. A manual click never repeats a business request.
  if(disposed||pending||suspendedAt!==null||previous!=='unavailable')return;
  return resume();
 }
 function invalidate(){
  pending?.abort();
  pending=null;
  confirmWake=true;
  if(['ready','unknown','unavailable'].includes(previous))publish(false,{database:'connection-checking'});
  else onPause();
 }
 function suspend(){
  if(disposed)return;
  suspendedAt=now();
  invalidate();
 }
 function resume(){
  if(disposed)return;
  suspendedAt=null;
  invalidate();
  return poll(true,true);
 }
 const publish=(ok,body)=>{
  previous=desktopConnectionStatus(ok,body,previous);
  // React may batch a fast check and its successful reply into one render.
  // Invalidate open confirmations even if no paused screen is painted.
  if(previous!=='ready')onPause();
  show(previous);
 };
 const gap=(from,to)=>to<from||to-from>8000;
 async function poll(force,canRefresh){
  if(disposed)return;
  const time=now(),resumed=gap(lastTick,time);
  // A missing Windows resume notification must not strand the window.
  if(suspendedAt!==null){
   if(!gap(suspendedAt,time))return;
   suspendedAt=null;
   force=true;
  }
  lastTick=time;
  // A suspended fetch or response body may never settle, even while
  // timers keep running. Supersede it and ignore any late completion.
  const expired=!!pending&&(time<pendingSince||time-pendingSince>(reloading?30000:8000));
  if(resumed||expired){
   // An inferred wake can also join an old server probe. Confirm before
   // staging any shop records, just as for an explicit Windows resume.
   if(reloadShop)confirmWake=true;
   pending?.abort();
   pending=null;
   if(previous==='ready'||previous==='unknown'||previous==='unavailable'){
    publish(false,{database:'connection-checking'});
   }
  }
  if(pending||(!resumed&&!expired&&!force&&time<nextPoll))return;
  const request=new AbortController();
  reloading=false;
  pending=request;
  pendingSince=time;
  let ok=false,body=null;
  try{
   const response=await read(request.signal);
   body=await response.json();
   ok=response.ok;
  }catch{/* A transport failure leaves billing paused. */}
  if(disposed||pending!==request)return;
  pending=null;
  const finished=now();
  // Regular timer ticks can keep lastTick fresh while a single stale read
  // remains outstanding. Check the age of this response independently.
  if(gap(lastTick,finished)||gap(time,finished)){
   if(reloadShop)confirmWake=true;
   // The network callback may run before the first timer after resume.
   // Preserve explicit incident evidence even if that response is old.
   if(body?.database==='recovery-required')publish(false,body);
   // A delayed read can itself span another sleep. Bound the immediate
   // refresh so a slow service cannot create an endless promise chain.
   if(canRefresh){
    if(!gap(lastTick,finished)&&['ready','unknown','unavailable'].includes(previous)){
     publish(false,{database:'connection-checking'});
    }
    return poll(true,false);
   }
   lastTick=finished;
   if(previous==='ready'||previous==='unknown'||previous==='unavailable'){
    publish(false,{database:'connection-checking'});
   }
   nextPoll=finished+2000;
   return;
  }
  // The first request may have joined a pre-suspend server probe.
  // Require a new, sequential observation before reenabling the UI.
  if(confirmWake&&desktopConnectionStatus(ok,body,previous)==='ready'){
   confirmWake=false;
   return poll(true,false);
  }
  const ready=desktopConnectionStatus(ok,body,previous)==='ready';
  // A restart can fit between healthy polls. Invalidate open confirmations
  // and use the usual staged shop refresh before accepting the new server.
  if(ready&&reloadShop&&previous==='ready'&&lastReadyServer&&
     (body.processId!==lastReadyServer.processId||body.buildVersion!==lastReadyServer.buildVersion)){
   publish(false,{database:'connection-checking'});
  }
  if(ready&&reloadShop&&previous!=='ready'&&previous!=='unknown'){
   pending=request;
   pendingSince=finished;
   reloading=true;
   show('restoring');
   let success=false;
   try{
    if(!Number.isSafeInteger(body.processId)||body.processId<1||typeof body.buildVersion!=='string'||!body.buildVersion)throw Error();
    const apply=await reloadShop(request.signal);
    if(disposed||pending!==request)return;
    const before=now();
    if(typeof apply!=='function'||gap(lastTick,before)||before<finished||before-finished>30000)throw Error();
    reloading=false;
    pendingSince=before;
    const proof=await read(request.signal);
    const current=await proof.json();
    if(disposed||pending!==request)return;
    const after=now();
    if(desktopConnectionStatus(proof.ok,current)!=='ready'){
     pending=null;
     reloading=false;
     publish(proof.ok,current);
     nextPoll=after+2000;
     return;
    }
    // Do not apply a buffered snapshot to a replacement server, session or shop.
    if(!gap(lastTick,after)&&!gap(before,after)&&current.processId===body.processId&&
       current.buildVersion===body.buildVersion)success=apply()===true;
   }catch{/* Leave the existing editor in place. */}
   if(disposed||pending!==request)return;
   pending=null;
   reloading=false;
   if(!success){
    publish(false,null);
    if(previous==='unavailable')show('refresh-failed');
    nextPoll=now()+5000;
    return;
   }
  }
  if(ready&&reloadShop)lastReadyServer={processId:body.processId,buildVersion:body.buildVersion};
  publish(ok,body);
  nextPoll=now()+(['checking','unavailable','recovery-checking'].includes(previous)?2000:previous==='ready'?15000:5000);
 }
 return {suspend,resume,recover,tick:(force=false)=>poll(force,true),dispose(){disposed=true;pending?.abort();pending=null;}};
}
