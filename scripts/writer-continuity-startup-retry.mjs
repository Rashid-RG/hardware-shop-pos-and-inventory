// Retry OPTIONAL guardian establishment only while the original writer is
// independently verified and ordinary startup remains healthy. A failed
// attempt is not permission to establish continuity after an incident.
// Registered desktops can opt into periodic healthy-session maintenance
// after initial success, without changing the original retry defaults.
/** @param {unknown} _error */
function ignoreStartupError(_error) {}

export function createContinuityStartupRetry({eligible,establish,now=Date.now,intervalMs=30000,onError=ignoreStartupError,keepChecking=false}){
 if(typeof eligible!=='function'||typeof establish!=='function'||typeof now!=='function'||typeof onError!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<1000||typeof keepChecking!=='boolean')throw Error('Invalid continuity startup retry.');
 let pending=null,completed=false,cancelled=false,next=0,last=undefined;
 const stop=()=>{cancelled=true;};
 const tick=()=>{
  if(cancelled||(completed&&!keepChecking))return Promise.resolve(false);
  if(!eligible()){stop();return Promise.resolve(false);}
  if(pending)return pending;
  const time=now();
  if(!Number.isFinite(time))return Promise.resolve(false);
  if(last!==undefined&&time<last)next=time+intervalMs;
  last=time;
  if(time<next)return Promise.resolve(false);
  next=time+intervalMs;
  pending=(async()=>{
   try{
    if(cancelled||!eligible()){stop();return false;}
    const established=await establish();
    if(cancelled||!eligible()){stop();return false;}
    if(established===true){completed=true;return true;}
    return false;
   }catch(error){
    if(!cancelled&&eligible())onError(error);
    else stop();
    return false;
   }
  })().finally(()=>{pending=null;});
  return pending;
 };
 return Object.freeze({tick,stop});
}
