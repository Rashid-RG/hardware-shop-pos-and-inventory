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
  if(error?.message!=='Query read timeout'||!initiallyEligible||!unchanged())throw error;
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
 run.pending=client=>!!active&&active.client===client;
 return run;
}

// Ordinary registered Windows idle sessions may need longer for a VM to wake.
// This is still a SAME-SESSION ownership check, not a replacement writer.
// A real connection error, false ownership, activity or changed checkpoint
// terminates the attempt immediately. Existing two-probe policy is unchanged.
export async function confirmRegisteredIdleWriterHeartbeat(probe,{eligible,onRetry,activityEpoch=()=>0n,idleCheckpoint,lastVerifiedAt,now=Date.now}){
 const epoch=activityEpoch(),checkpoint=idleCheckpoint();
 const unchanged=()=>eligible()&&activityEpoch()===epoch&&typeof checkpoint==='string'&&/^[a-f0-9]{64}$/.test(checkpoint)&&idleCheckpoint()===checkpoint;
 if(!unchanged())return confirmIdleWriterHeartbeat(probe,{eligible,onRetry,activityEpoch});
 // Keep the ordinary four-read budget. Only an idle desktop with a
 // measured clock gap gets two extra five-second reads on this same session.
 // Admission is paused throughout the retry. Never refresh a pre-sleep
 // result as if it were proof obtained after waking.
 let wake=Number.isFinite(lastVerifiedAt)&&lastVerifiedAt>0&&desktopWriterCheckDue(lastVerifiedAt,now());
 for(let attempt=0;attempt<(wake?6:4);attempt++){
  const started=now();
  let owned;
  try{
   owned=await probe();
  }catch(error){
   if(error?.message!=='Query read timeout'||!unchanged())throw error;
   if(desktopWriterCheckDue(started,now()))wake=true;
   if(attempt===(wake?5:3))throw error;
   if(attempt===0)onRetry();
   if(!unchanged())throw error;
   continue;
  }
  if(owned!==true)return false;
  if(!desktopWriterCheckDue(started,now()))return attempt===0||unchanged();
  if(!unchanged())return false;
  wake=true;
  if(attempt===0)onRetry();
  if(!unchanged())return false;
 }
 return false;
}
