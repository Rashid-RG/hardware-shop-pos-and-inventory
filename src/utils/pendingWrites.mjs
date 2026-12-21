// UI interlock only. Never infer transaction success, retry a request, or
// replace the backend's independent writer, checkpoint and commit checks.
// Some GETs own a Drive lock, a temporary package or row locks. Let
// these finish on ordinary close without retiring the editable bookmark.
const guardedReads=new Set([
 '/api/backup/cloud-quota','/api/backup/cloud-recovery-sets',
 '/api/backup/cloud-retention-review','/api/backup/local-package'
]);
function closeSensitiveRead(path){
 return guardedReads.has(path)||
  /^\/api\/transactions\/[^/]+\/mixed-refund-preview$/.test(path)||
  /^\/api\/ledger\/(?:import-charge-recoveries|supplier-refunds)\/[^/]+\/availability$/.test(path);
}
export function watchApiWrites(target) {
 const original=target.fetch;
 let pending=0;
 function watched(input,init){
  const method=String(init?.method??input?.method??'GET').toUpperCase();
  const write=['POST','PUT','PATCH','DELETE'].includes(method);
  if(!write&&method!=='GET')return original.call(target,input,init);
  let url;
  try{url=new URL(input?.url??input,target.location.href);}
  catch{return original.call(target,input,init);}
  const path=url.pathname;
  if(url.origin!==target.location.origin||!path.startsWith('/api/')||(!write&&!closeSensitiveRead(path)))return original.call(target,input,init);
  // A lost response must never turn a submitted form back into fresh input.
  if(write&&(path!=='/api/invoice-draft'||method!=='PUT'))target.dispatchEvent?.(new Event('ars:before-write'));
  pending++;
  try{return original.call(target,input,init).finally(()=>{pending--;});}
  catch(error){pending--;throw error;}
 }
 target.fetch=watched;
 return {busy:()=>pending>0,dispose(){if(target.fetch===watched)target.fetch=original;}};
}
