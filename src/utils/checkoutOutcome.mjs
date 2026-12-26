// A receipt lookup cannot post a sale. Keep the exact protected draft on
// any missing, malformed, expired or unauthenticated response.
export async function lookupCheckoutReceipt(body,request,signal){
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
  return !signal.aborted&&value?.state==='saved'&&value.id==='tx-'+id&&
   typeof value.invoiceNumber==='string'&&value.invoiceNumber.trim()?value.invoiceNumber:null;
 }catch{return null;}
}
