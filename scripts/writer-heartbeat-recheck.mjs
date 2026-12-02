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
