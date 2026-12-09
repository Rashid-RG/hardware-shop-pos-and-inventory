import type {CustomerCreditPayment,SalesTransaction} from '../types';
import type {CustomerReturnHistory} from './customerReturnHistory';
import {sumMoney,validStoredMoney} from './invoiceTotals.ts';

export type ClearedCollectionEvidence={shopId?:string;paymentId?:string|null;customerId?:string;invoiceId?:string|null;status:string;amount:number;clearanceReviewRequired?:boolean;refundReviewRequired?:boolean;refundedAmount?:number|null};
export type CollectionClassification='Received'|'Refunded'|'Advance allocation'|'Review';
/** Retained receipts by original receipt date, NOT a net cash-flow statement.
 * Missing return evidence never becomes an assumed zero refund. */
export function classifyCollection(p:CustomerCreditPayment,invoices:SalesTransaction[],history:CustomerReturnHistory|undefined,cheques?:readonly ClearedCollectionEvidence[]):CollectionClassification{
 if(!history||history.shopId!==p.shopId||!validStoredMoney(p.amount)||p.amount<=0)return 'Review';
 const invoice=p.invoiceId?invoices.find(i=>i.shopId===p.shopId&&i.id===p.invoiceId&&i.customerId===p.customerId):undefined;
 if(p.invoiceId&&!invoice)return 'Review';
 const refunds=history.refunds.filter(r=>r.paymentId===p.id);
 if(p.paymentMethod==='Cheque'){
  const matches=cheques?.filter(q=>q.shopId===p.shopId&&q.paymentId===p.id)??[];
  const q=matches[0];
  if(matches.length!==1||!q||q.status!=='Cleared'||q.customerId!==p.customerId||(q.invoiceId??null)!==(p.invoiceId??null)||q.amount!==p.amount||q.clearanceReviewRequired!==false||q.refundReviewRequired!==false||q.refundedAmount!==(refunds.length?p.amount:0))return 'Review';
 }
 if(refunds.length){
  const r=refunds[0];
  return refunds.length===1&&r.shopId===p.shopId&&r.customerId===p.customerId&&r.invoiceId===p.invoiceId&&invoice?.status==='Refunded'&&r.amount===p.amount&&['Cash','Bank Transfer','Cheque'].includes(p.paymentMethod)?'Refunded':'Review';
 }
 if(invoice?.status==='Refunded')return 'Review';
 if(p.paymentMethod==='Advance Allocation')return 'Advance allocation';
 return ['Cash','Bank Transfer','Cheque'].includes(p.paymentMethod)?'Received':'Review';
}
export function summarizeCollections<T extends {amount:number;classification:CollectionClassification}>(rows:T[]){
 const sum=(kind:CollectionClassification)=>sumMoney(rows.filter(r=>r.classification===kind).map(r=>r.amount));
 return {received:sum('Received'),refunded:sum('Refunded'),allocated:sum('Advance allocation'),reviewCount:rows.filter(r=>r.classification==='Review').length};
}
