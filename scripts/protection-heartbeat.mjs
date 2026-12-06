// Continuous gate observation independent of the staged ownership checks.
// No overlapping heartbeat queries; timeout or observation failure poisons
// the scope. The caller retains durable maintenance evidence on failure.
export function startProtectionHeartbeat({observe,onLoss,intervalMs=2000,timeoutMs=10000}={}){
 if(typeof observe!=='function'||typeof onLoss!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<1||!Number.isSafeInteger(timeoutMs)||timeoutMs<1)throw Error('Invalid protection heartbeat.');
 let stopped=false,timer,deadline,inFlight=false;
 function stop(){
  stopped=true;clearTimeout(timer);clearTimeout(deadline);
 }
 function fail(){
  if(stopped)return;
  stop();onLoss();
 }
 function schedule(){
  if(stopped)return;
  timer=setTimeout(tick,intervalMs);timer.unref?.();
 }
 async function tick(){
  if(stopped||inFlight)return;
  inFlight=true;
  deadline=setTimeout(fail,timeoutMs);deadline.unref?.();
  try{
   if(await observe()!==true){fail();return;}
  }catch{fail();return;}
  finally{clearTimeout(deadline);inFlight=false;}
  schedule();
 }
 schedule();
 return Object.freeze({stop});
}

// Observe additional leases only when the transition epoch is stable.
// Gate observation is unconditional. A definitive absent lease during a
// concurrent authorized transfer is stale; a query failure is never stale.
export async function observeStableProtection({observeGate,snapshot,observeLease,isMissing}){
 if(await observeGate()!==true)return false;
 const initial=snapshot();
 if(!initial)return true;
 for(const lease of initial.leases){
  try{await observeLease(lease);}
  catch(error){
   if(isMissing(error)&&snapshot()?.epoch!==initial.epoch)return true;
   throw error;
  }
  if(snapshot()?.epoch!==initial.epoch)return true;
 }
 return true;
}
