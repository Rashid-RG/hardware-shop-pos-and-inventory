import {transactionRoute} from '../../scripts/desktop-transaction-routes.mjs';
import {isCalculationRequest,isLockingPreview} from '../../scripts/preview-requests.mjs';
// UI interlock only. Never infer transaction success, retry a request, or
// replace the backend's independent writer, checkpoint and commit checks.
// Some GETs own a Drive lock, a temporary package or row locks. Let
// these finish on ordinary close without retiring the editable bookmark.
const guardedReads=new Set([
 '/api/backup/cloud-quota','/api/backup/cloud-recovery-sets',
 '/api/backup/cloud-retention-review','/api/backup/local-package'
]);
// Synchronous per-window gate, including portals, delayed callbacks and
// writes initiated before React has painted the reconnecting banner.
const pausedWindows=new WeakSet();
// Keep the last pause identity after readiness returns. A storage operation
// can outlive both suspend and resume, even without a paused React render.
const lastPause=new WeakMap();
export function setDesktopWritesPaused(target,paused){
 if(!paused){pausedWindows.delete(target);return;}
 if(pausedWindows.has(target))return;
 pausedWindows.add(target);
 lastPause.set(target,Symbol());
 target.dispatchEvent?.(new Event('ars-writes-paused'));
}
export function watchApiWrites(target) {
 const original=target.fetch;
 let pending=0;
 function watched(input,init){
  const method=String(init?.method??input?.method??'GET').toUpperCase();
  const mutatingMethod=['POST','PUT','PATCH','DELETE'].includes(method);
  if(!mutatingMethod&&method!=='GET')return original.call(target,input,init);
  let url;
  try{url=new URL(input?.url??input,target.location.href);}
  catch{return original.call(target,input,init);}
  const path=url.pathname;
  if(url.origin!==target.location.origin||!path.startsWith('/api/'))return original.call(target,input,init);
  const route=path.slice(4);
  const preview=isLockingPreview(method,route)||isCalculationRequest(method,route);
  if(!mutatingMethod&&!preview&&!guardedReads.has(path))return original.call(target,input,init);
  // Wait for previews on normal close, but never invalidate a saved form or
  // report a lost business write when only a calculation failed.
  const write=mutatingMethod&&!preview;
  const pausedReply=()=>Response.json({code:'DATABASE_CONNECTION_CHECKING',error:'Reconnecting. This request was not submitted. Please check your work when the system is ready.'},{status:503,headers:{'Cache-Control':'no-store'}});
  if(mutatingMethod&&pausedWindows.has(target))return Promise.resolve(pausedReply());
  const pauseAtStart=lastPause.get(target);
  // A lost response must never turn a submitted form back into fresh input.
  // Recovery can register its durable bookmark invalidation synchronously.
  // No business request starts until that deletion is confirmed.
  const barriers=[];
  if(write&&(path!=='/api/invoice-draft'||method!=='PUT')){
   const detail={waitUntil:promise=>barriers.push(Promise.resolve(promise))};
   target.dispatchEvent?.(new CustomEvent('ars:before-write',{detail}));
  }
  pending++;
  const refused=()=>Response.json({code:'DRAFT_RECOVERY_NOT_CONFIRMED',error:'Recovery storage could not be confirmed. No request was submitted. Check storage and retry.'},{status:503,headers:{'Cache-Control':'no-store'}});
  // An interrupted POST can finish on the server even after fetch rejects.
  // Wake the readiness monitor immediately. Never resend the operation.
  const recheck=()=>{if(write)target.dispatchEvent?.(new Event('ars-write-interrupted'));};
  const send=()=>{
   // Check immediately before transport. Never cancel or replay a request
   // already sent: checkout must reconcile it using the original receipt.
   if(write&&lastPause.get(target)!==pauseAtStart)return Promise.resolve(pausedReply());
   const signal=init?.signal??input?.signal;
   if(write&&path!=='/api/transactions'&&target.crypto?.randomUUID&&
      ['127.0.0.1','localhost'].includes(url.hostname)&&transactionRoute(method,route)){
    const headers=new Headers(init?.headers??input?.headers);
    if(headers.has('Authorization')){
     const key=target.crypto.randomUUID();
     headers.set('X-ARS-Delivery',key);
     const lookup=new Headers({'X-ARS-Delivery':key,Authorization:headers.get('Authorization')});
     if(headers.has('X-Shop-Id'))lookup.set('X-Shop-Id',headers.get('X-Shop-Id'));
     // Keep the submit interlock through the last byte, including a
     // connection that drops after HTTP headers have arrived.
     return original.call(target,input,{...init,headers}).then(async response=>{
      if(response.status===503)recheck();
      if(response.ok&&response.headers.get('content-type')?.includes('application/json'))await response.clone().arrayBuffer();
      return response;
     }).catch(async error=>{
      recheck();
      for(const wait of [150,300,600,1200,2000,3000,4000]){
       if(signal?.aborted)break;
       await new Promise(done=>setTimeout(done,wait));
       if(signal?.aborted)break;
       try{
        const result=await original.call(target,'/api/desktop-operation-result',{
         method:'GET',headers:lookup,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(2500)
        });
        if([401,403].includes(result.status))break;
        if((result.ok||result.status===409)&&result.headers.get('X-ARS-Delivery')===key&&result.headers.get('content-type')?.includes('application/json')){
         const payload=await result.clone().json();
         if(!signal?.aborted&&(result.ok||payload?.code==='TRANSACTION_ROLLED_BACK'))return result;
        }
       }catch{/* Only the original reply may complete this request. */}
      }
      throw error;
     });
    }
   }
   return original.call(target,input,init).then(response=>{
    if(response.status===503)recheck();
    return response;
   },error=>{recheck();throw error;});
  };
  try{
   // Preserve the immediate path for requests without a recovery barrier.
   const result=barriers.length?Promise.all(barriers).then(values=>
    values.some(value=>value!==true)?refused():send(),()=>refused()):send();
   return result.finally(()=>{pending--;});
  }catch(error){pending--;throw error;}
 }
 target.fetch=watched;
 return {busy:()=>pending>0,dispose(){if(target.fetch===watched)target.fetch=original;}};
}

