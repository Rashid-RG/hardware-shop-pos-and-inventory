import {chequeAmountCents,type CheckoutChequeAllocation} from './checkoutCheque';
export type ImmediateCheckoutPayment={method:'Cash'|'Bank Transfer';accountId:string;amount:number};
export function normalizeImmediateCheckoutPayments(input:unknown):ImmediateCheckoutPayment[]{
 if(!Array.isArray(input)||input.length<1||input.length>2)throw Error('Select one or two immediate payment methods.');
 const used=new Set<string>(),accounts=new Set<string>();
 return input.map(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>!['method','accountId','amount'].includes(key)))throw Error('Invalid mixed payment details.');
  const {method,accountId,amount}=raw;
  if(!['Cash','Bank Transfer'].includes(method)||typeof accountId!=='string'||!accountId.trim()||accountId!==accountId.trim()||accountId.length>200||used.has(method)||accounts.has(accountId))throw Error('Select distinct valid cash and bank payment accounts.');
  chequeAmountCents(amount);used.add(method);accounts.add(accountId);
  return {method,accountId,amount};
 });
}
export function planMixedCheckout(total:number,immediate:ImmediateCheckoutPayment[],cheques:CheckoutChequeAllocation[]=[]){
 const totalCents=chequeAmountCents(total);
 const receivedCents=immediate.reduce((sum,row)=>sum+chequeAmountCents(row.amount),0);
 const pendingCents=cheques.reduce((sum,row)=>sum+chequeAmountCents(row.amount),0);
 const outstandingCents=totalCents-receivedCents;
 if(receivedCents<=0||outstandingCents<=0)throw Error('Mixed credit checkout requires positive immediate funds and remaining debt.');
 if(pendingCents>outstandingCents)throw Error('Cheque amounts exceed remaining invoice debt.');
 return {totalCents,receivedCents,pendingCents,outstandingCents,otherCreditCents:outstandingCents-pendingCents};
}
