// Device-local recovery marker, scoped to shop and invoice, shared by
// operators on this browser profile. Not a payment instruction or server proof.
export type RefundRecoveryMarker={schema:1;shopId:string;invoiceId:string;fingerprint:string;createdAt:string};
export const refundRecoveryKey=(shopId:string,invoiceId:string)=>'ars:refund-review:v1:'+JSON.stringify([shopId,invoiceId]);
export function readRefundRecovery(storage:Storage,shopId:string,invoiceId:string):{state:'clear'|'pending'|'unavailable';marker?:RefundRecoveryMarker}{
 try{
  if(!shopId||!invoiceId)return {state:'unavailable'};
  const raw=storage.getItem(refundRecoveryKey(shopId,invoiceId));
  if(raw===null)return {state:'clear'};
  const p=JSON.parse(raw);
  if(p?.schema!==1||p.shopId!==shopId||p.invoiceId!==invoiceId||typeof p.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(p.fingerprint)||typeof p.createdAt!=='string'||!Number.isFinite(Date.parse(p.createdAt)))return {state:'unavailable'};
  return {state:'pending',marker:p};
 }catch{return {state:'unavailable'};}
}
export function preserveRefundRecovery(storage:Storage,marker:RefundRecoveryMarker):boolean{
 try{
  const key=refundRecoveryKey(marker.shopId,marker.invoiceId);
  if(readRefundRecovery(storage,marker.shopId,marker.invoiceId).state!=='clear')return false;
  storage.setItem(key,JSON.stringify(marker));
  return storage.getItem(key)===JSON.stringify(marker);
 }catch{return false;}
}
export function retireRefundRecovery(storage:Storage,marker:RefundRecoveryMarker):boolean{
 try{
  const key=refundRecoveryKey(marker.shopId,marker.invoiceId);
  if(storage.getItem(key)!==JSON.stringify(marker))return false;
  storage.removeItem(key);return storage.getItem(key)===null;
 }catch{return false;}
}
export function refundRecoveryState(shopId:string,invoiceId:string):ReturnType<typeof readRefundRecovery>{
 try{return readRefundRecovery(window.localStorage,shopId,invoiceId);}catch{return {state:'unavailable' as const};}
}
