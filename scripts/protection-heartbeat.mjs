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
