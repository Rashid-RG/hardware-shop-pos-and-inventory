import {chequeAmountCents,type CheckoutChequeAllocation} from './checkoutCheque.ts';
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

export type CheckoutPaymentSummary={cash:number;bankTransfer:number;pendingCheques:number;otherCredit:number;outstandingAtIssue:number};
export function checkoutPaymentSummary(total:number,immediate:ImmediateCheckoutPayment[],cheques:CheckoutChequeAllocation[]):CheckoutPaymentSummary{
 const totalCents=chequeAmountCents(total);
 const cash=immediate.filter(x=>x.method==='Cash').reduce((n,x)=>n+chequeAmountCents(x.amount),0);
 const bank=immediate.filter(x=>x.method==='Bank Transfer').reduce((n,x)=>n+chequeAmountCents(x.amount),0);
 const pending=cheques.reduce((n,x)=>n+chequeAmountCents(x.amount),0);
 const outstanding=totalCents-cash-bank;
 if(outstanding<0||pending>outstanding)throw Error('Payment amounts exceed invoice total.');
 return {cash:cash/100,bankTransfer:bank/100,pendingCheques:pending/100,otherCredit:(outstanding-pending)/100,outstandingAtIssue:outstanding/100};
}
export function readCheckoutPaymentSummary(value:unknown,total:number):CheckoutPaymentSummary|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return;
 const row=value as Record<string,unknown>;
 const keys=['cash','bankTransfer','pendingCheques','otherCredit','outstandingAtIssue'] as const;
 try{
 const cents=keys.map(k=>row[k]===0?0:chequeAmountCents(row[k]));
 if(cents[0]+cents[1]+cents[2]+cents[3]!==chequeAmountCents(total)||cents[2]+cents[3]!==cents[4])return;
 return Object.fromEntries(keys.map((key,i)=>[key,cents[i]/100])) as CheckoutPaymentSummary;
 }catch{return;}
}
