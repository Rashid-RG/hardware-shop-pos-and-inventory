// Keep an already submitted device request alive across UI cleanup. A new
// scheduler on this window waits for the old transport to settle.
const inflight=new WeakMap();

// Runs only during an authenticated local owner's ready session. The
// desktop readiness monitor recreates this task after each wake, including
// a missed power event detected from a gap in its own local heartbeat.
export function scheduleDeviceMaintenance({token,host=window,doc=document,send=fetch,clock=Date.now}){
 const headers={Authorization:'Bearer '+token};
 const url='/api/admin/cloud-account';
 const retries=[15000,60000,300000,1800000];
 let stopped=false,request=null,wakeTimer,deadline,next=0,failures=0;
 function schedule(delay){
  host.clearTimeout(wakeTimer);
  if(stopped)return;
  next=clock()+delay;
  wakeTimer=host.setTimeout(check,delay);
 }
 function retry(){schedule(retries[Math.min(failures++,retries.length-1)]);}
 function cancel(){
  host.clearTimeout(deadline);
  host.clearTimeout(wakeTimer);
  const old=request;
  request=null;
  // Only the read-only eligibility request can be abandoned. Once a POST
  // is sent the next session must wait for its transport to settle.
  if(old?.gate){
   if(inflight.get(host)===old)inflight.delete(host);
   old.gate.abort();
  }
  next=0;
 }
 async function check(){
  if(stopped||doc.hidden||request)return;
  if(inflight.has(host)){schedule(15000);return;}
  if(host.navigator?.onLine===false){schedule(30000);return;}
  const active={gate:new AbortController()};
  request=active;
  const current=()=>!stopped&&request===active&&!doc.hidden;
  // Expire this observer. A retry waits for the outstanding request.
  deadline=host.setTimeout(()=>{
   if(request===active){cancel();retry();}
  },60000);
  const opts={cache:'no-store',headers};
  inflight.set(host,active);
  try{
   const gate=await send(url+'/maintenance-status',{...opts,signal:active.gate.signal});
   if(!gate.ok)throw Error();
   const availability=await gate.json();
   if(!current())return;
   if(availability.enabled!==true){
    if(availability.retry===true)retry();else schedule(1800000);
    return;
   }
   active.gate=null;
   const response=await send(url+'/maintain',{...opts,method:'POST',
    headers:{...headers,'Content-Type':'application/json'},body:'{}'});
   if(!response.ok)throw Error();
   const data=await response.json();
   if(!current())return;
   if(typeof data.renewed!=='boolean'||typeof data.connected!=='boolean')throw Error();
   failures=0;
   schedule(6*3600000);
   if(data.connected)host.dispatchEvent(new Event(data.renewed?'ars-device-renewed':'ars-recovery-connected'));
  }catch{if(current())retry();}
  finally{
   if(inflight.get(host)===active)inflight.delete(host);
   if(request===active){request=null;host.clearTimeout(deadline);}
  }
 }
 function visible(){
  if(doc.hidden){if(request)cancel();return;}
  if(!request&&clock()>=next)schedule(1000);
 }
 function offline(){cancel();schedule(30000);}
 function online(){
  if(!request&&!doc.hidden)schedule(1500);
 }
 function stop(){
  stopped=true;
  cancel();
  host.removeEventListener('offline',offline);
  host.removeEventListener('online',online);
  host.removeEventListener('ars-system-suspend',stop);
  doc.removeEventListener('visibilitychange',visible);
 }
 host.addEventListener('offline',offline);
 host.addEventListener('online',online);
 host.addEventListener('ars-system-suspend',stop);
 doc.addEventListener('visibilitychange',visible);
 schedule(2000);
 return stop;
}
