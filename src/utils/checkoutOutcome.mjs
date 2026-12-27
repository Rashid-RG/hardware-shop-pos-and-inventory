// Limit the UI wait across both headers and JSON. Never abort an admitted
// POST: its server transaction and the desktop close guard must settle on
// their own. No late response can clear the current draft or start printing.
export async function readCheckoutReply(pending,body,timeoutMs=45000){
 const start=Date.now();
 let timer;
 try{
  const reply=Promise.resolve(pending).then(async response=>{
   const data=await response.json();
   // On resume a buffered response can run before its overdue timer.
   const elapsed=Date.now()-start;
   if(elapsed<0||elapsed>=timeoutMs)throw Error('Invoice reply overdue.');
   if(response.ok){
    const id=JSON.parse(body)?.requestId;
    if(!id||data?.id!=='tx-'+id||typeof data.invoiceNumber!=='string'||!data.invoiceNumber.trim())
     throw Error('Unverified invoice confirmation.');
   }
   return {ok:response.ok,data};
  });
  /** @type {Promise<never>} */
  const deadline=new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('Invoice reply overdue.')),timeoutMs);
  });
  return await Promise.race([reply,deadline]);
 }finally{clearTimeout(timer);}
}

// A receipt lookup cannot post a sale. Keep the exact protected draft on
// any missing, malformed, expired or unauthenticated response.
export async function checkCheckoutOutcome(body,request,signal){
 try{
  const payload=JSON.parse(body);
  const id=payload?.requestId;
  if(signal.aborted||typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))return null;
  const data=new TextEncoder().encode(JSON.stringify(payload));
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  if(signal.aborted)return null;
  const response=await request('/api/transactions/checkout-outcome',{
   method:'GET',cache:'no-store',signal,
   headers:{'X-ARS-Request-Id':id,'X-ARS-Request-Hash':Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')}
  });
  if(!response.ok||signal.aborted)return null;
  const value=await response.json();
  if(!signal.aborted&&value?.state==='unconfirmed'&&payload.draftRevision===id&&payload.recoveryVersion===1){
   return await resolveInvoiceDraft(id,request,signal);
  }
  return !signal.aborted&&value?.state==='saved'&&value.id==='tx-'+id&&
   typeof value.invoiceNumber==='string'&&value.invoiceNumber.trim()?value.invoiceNumber:null;
 }catch{return null;}
}


export async function lookupCheckoutReceipt(body,request,signal){
 const receipt=await checkCheckoutOutcome(body,request,signal);
 return typeof receipt==='string'?receipt:null;
}

// The server must retire exactly this checkout revision, even if the original
// request has not reached the server yet. No invoice or payment is submitted.
export async function resolveInvoiceDraft(id,request,signal){
 if(signal.aborted||typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))return null;
 const result=await readDraftMutation(request('/api/invoice-draft/resolve',{method:'POST',cache:'no-store',body:JSON.stringify({requestId:id})}),signal);
 if(signal.aborted||result?.state!=='not-saved'||result.checkoutRevision!==id||result.revision===id||!result.draft)return null;
 return result;
}

// Stop waiting in the editor without cancelling an admitted database write.
// The transport still owns its pending-write guard until it actually ends.
export async function readDraftMutation(response,signal){
 let cancel;
 const closed=new Promise((_,reject)=>{
  cancel=()=>reject(Error('Draft reply no longer current.'));
  if(signal.aborted)cancel();
  else signal.addEventListener('abort',cancel,{once:true});
 });
 try{
  return await Promise.race([closed,Promise.resolve(response).then(async reply=>{
   if(!reply.ok)throw Error('Draft reply unavailable.');
   return reply.json();
  })]);
 }finally{signal.removeEventListener('abort',cancel);}
}
