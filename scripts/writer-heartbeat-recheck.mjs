// Retry a delayed idle read once, on the same caller-owned session only.
// pg Client query_timeout bounds each read. No reconnect or flag reset.
export async function confirmIdleWriterHeartbeat(probe,{eligible,onRetry,activityEpoch=()=>0n}){
 // Capture idle eligibility at the start as well as after a timeout.
 // A mutation active when the probe began makes retry unsafe even if it later finishes.
 const epoch=activityEpoch(),initiallyEligible=eligible();
 const unchanged=()=>eligible()&&activityEpoch()===epoch;
 try{return (await probe())===true;}
 catch(error){
  // node-postgres reports its client-side query deadline with this message.
  // All other errors, explicit ownership loss and uncertain writes fail closed.
  if(error?.message!=='Query read timeout'||'code' in error||!initiallyEligible||!unchanged())throw error;
  onRetry();
  if(!unchanged())throw error;
  const owned=await probe();
  return owned===true&&unchanged();
 }
}

/** An idle registered desktop must re-prove its current writer after a clock gap. */
export function desktopWriterCheckDue(lastVerified, now=Date.now(), maxGap=8000){
 return !Number.isFinite(lastVerified)||lastVerified<=0||!Number.isFinite(now)||now<lastVerified||now-lastVerified>maxGap;
}

// Diagnostic callers share a bounded read on the identical client. Never share
// a result across clients; transaction fencing still uses its own strict probe.
export function createWriterReadSingleFlight(){
 let active=null;
 const run=(client,check)=>{
  if(active?.client===client)return active.promise;
  const entry={client,promise:null};
  entry.promise=Promise.resolve().then(check).finally(()=>{
   if(active===entry)active=null;
  });
  active=entry;
  return entry.promise;
 };
 run.waitForPending=client=>active&&active.client===client?active.promise:undefined;
 run.pending=client=>!!active&&active.client===client;
 return run;
}

// Only a registered, continuously idle desktop gets a wake window.
// Keep the normal four reads and the five-second pg query deadline. On wake,
// space six fresh reads so the local VM has time to respond. Never reacquire
// a lock, reconnect a client, or repeat a business operation here.
const wakeWaitMs=[1000,2000,4000,8000,12000];
// Only a long forward gap permits three extra reads. Accumulated ordinary
// timeouts and scheduled backoff are not evidence of suspension.
const slowWaitMs=[10000,15000,20000];
const longGap=(from,to,planned=0)=>Number.isFinite(from)&&from>0&&Number.isFinite(to)&&to-from-planned>=30000;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function confirmRegisteredIdleWriterHeartbeat(probe,{
 eligible,onRetry,activityEpoch=()=>0n,idleCheckpoint,lastVerifiedAt,now=Date.now,wait=delay,allowSlowWake=()=>false,closingIdle=()=>false
}){
 const epoch=activityEpoch(),checkpoint=idleCheckpoint();
 const unchanged=()=>eligible()&&activityEpoch()===epoch&&typeof checkpoint==='string'&&/^[a-f0-9]{64}$/.test(checkpoint)&&idleCheckpoint()===checkpoint;
 if(!unchanged()){
  // A successful reply queued before suspension cannot prove post-wake
  // ownership. Busy or unproven sessions never enter extended idle retries.
  return confirmIdleWriterHeartbeat(async()=>{
   const start=now();
   return (await probe())===true&&!desktopWriterCheckDue(start,now());
  },{eligible,onRetry,activityEpoch});
 }
 let paused=false;
 const pause=()=>{if(!paused){paused=true;onRetry();}};
 const initial=now(),verified=Number.isFinite(lastVerifiedAt)&&lastVerifiedAt>0;
 let slowWake=longGap(lastVerifiedAt,initial);
 let wake=verified&&desktopWriterCheckDue(lastVerifiedAt,initial);
 if(wake)pause();
 let attempts=0;
 // A sleep during the final read must not exhaust the new wake window.
 // Bound even repeated clock jumps. Never accept an answer across a gap.
 for(let total=0;total<12;total++){
  if(paused&&!unchanged())return false;
  const started=now();
  let timeout;
  try{
   if((await probe())!==true)return false;
  }catch(error){
   if(error?.message!=='Query read timeout'||'code' in error||!unchanged())throw error;
   timeout=error;
  }
  const finished=now();
  // Even a shorter first probe can cross the freshness deadline when
  // the last verified read was already several seconds old.
  if(desktopWriterCheckDue(started,finished)||
     (!timeout&&!wake&&verified&&desktopWriterCheckDue(lastVerifiedAt,finished))){
   if(!unchanged())return false;
   slowWake ||= longGap(started,finished);
   wake=true;
   attempts=0;
  }else{
   if(!timeout)return !paused||unchanged();
   attempts++;
   // Several short timeouts can span the stale-writer threshold even
   // when no single read crossed it. Use the remaining wake budget only.
   // Count all earlier timeouts and keep the original checkpoint and epoch.
   if(!wake&&Number.isFinite(lastVerifiedAt)&&lastVerifiedAt>0&&
      desktopWriterCheckDue(lastVerifiedAt,finished))wake=true;
  }
  const extended=wake&&attempts>wakeWaitMs.length;
  if(total===11||(!wake&&attempts>=4)||
     (extended&&(!slowWake||attempts>wakeWaitMs.length+slowWaitMs.length||allowSlowWake()!==true))){
   if(timeout)throw timeout;
   return false;
  }
  pause();
  if(!unchanged())return false;
  if(wake&&attempts>0){
   // A second suspend can interrupt the wait itself. Discount the planned
   // delay so the longer waits do not reset the retry counter on their own.
   const ms=extended?slowWaitMs[attempts-wakeWaitMs.length-1]:wakeWaitMs[attempts-1],from=now();
   await wait(ms);
   if(extended&&allowSlowWake()!==true){
    // Close may arrive during a wait already admitted while idle. Finish
    // that one read only, with the original checkpoint on both sides.
    // The caller keeps admission closed and drains the same writer.
    if(closingIdle()!==true||!unchanged())return false;
    const finalStart=now();
    return (await probe())===true&&!desktopWriterCheckDue(finalStart,now())&&
     closingIdle()===true&&unchanged();
   }
   const until=now();
   slowWake ||= longGap(from,until,ms);
   if(desktopWriterCheckDue(from,until,ms+8000))attempts=0;
  }
 }
 return false;
}

// A scheduler cycle is a notification, never a credential. A timeout ends
// only the wait. The underlying operation must run to its own conclusion.
export function createBackgroundCompletion(epoch){
 let finish,waiting=false;
 const done=new Promise(resolve=>{finish=resolve;});
 return Object.freeze({
  epoch,done,finish:ok=>finish(ok===true),
  get waitingForWake(){return waiting;},
  deferWake(){waiting=true;},
  verifiedAfterWake(){waiting=false;}
 });
}

// One wait per coalesced check. Bound it independently of the writer reads.
// Success still requires a durable idle checkpoint and fresh lock verification.
export async function waitForBackgroundCompletion(cycle,epoch,{
 now=Date.now,schedule=setTimeout,cancel=clearTimeout
}={}){
 if(!cycle||cycle.epoch!==epoch||typeof epoch!=='bigint'||!cycle.done)return 'unverified';
 const start=now(),limit=15000;
 let timer;
 try{
  const result=await Promise.race([
   cycle.done,
   new Promise(resolve=>{timer=schedule(()=>resolve('expired'),limit);})
  ]);
  const elapsed=now()-start;
  if(result==='expired'||!Number.isFinite(elapsed)||elapsed<0||elapsed>=limit)return 'expired';
  return result===true?'finished':'unverified';
 }finally{cancel(timer);}
}
