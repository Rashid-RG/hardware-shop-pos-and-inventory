// UI interlock only. Never infer transaction success, retry a request, or
// replace the backend's independent writer, checkpoint and commit checks.
export function watchApiWrites(target) {
 const original=target.fetch;
 let pending=0;
 function watched(input,init){
  const method=String(init?.method??input?.method??'GET').toUpperCase();
  let write=false;
  if(['POST','PUT','PATCH','DELETE'].includes(method)){
   const url=new URL(input?.url??input,target.location.href);
   write=url.origin===target.location.origin&&url.pathname.startsWith('/api/');
  }
  if(!write)return original.call(target,input,init);
  // Before any business submission, retire the editable bookmark. A lost
  // response must never turn a submitted form back into fresh input.
  const path=new URL(input?.url??input,target.location.href).pathname;
  if(path!=='/api/invoice-draft'||method!=='PUT')target.dispatchEvent?.(new Event('ars:before-write'));
  pending++;
  try{return original.call(target,input,init).finally(()=>{pending--;});}
  catch(error){pending--;throw error;}
 }
 target.fetch=watched;
 return {busy:()=>pending>0,dispose(){if(target.fetch===watched)target.fetch=original;}};
}
