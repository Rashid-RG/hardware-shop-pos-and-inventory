export type Receivable={
 source:'Sale'|'Historical';id:string;invoice_number:string;customer_id:string|null;customer_name:string;
 invoice_day:string;due_date:string|null;due_date_evidence:string|null;due_date_recorded_by:string|null;
 total:number;paid:number;return_reduction:number;return_count:number;pending_cheques:number;
 uncovered?:number|null;outstanding:number;invoice_age:number;overdue_days:number|null;bucket:string;
};
export type Activity={
 date:string;kind:'Payment'|'Sales return'|'Payment refund'|'Return refund'|'Cheque';
 reference:string;detail:string;amount:number;extra:number;
};
export const filters=['Open','All','Unpaid','Partially paid','Fully paid','Returned','Pending cheque','Review'] as const;
export type Filter=typeof filters[number];
export const rupees=(n:number)=>n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
export const sum=(values:number[])=>values.reduce((acc,n)=>acc+Math.round(n*100),0)/100;
export function status(i:Receivable){
 if(i.bucket==='Review')return 'Review';
 if(i.outstanding>0)return i.paid>0?'Partially paid':'Unpaid';
 if(i.return_reduction>0)return i.paid>0?'Paid + return':'Returned';
 return 'Fully paid';
}
export function matches(i:Receivable,filter:Filter){
 switch(filter){
  case 'All':return true;
  case 'Open':return i.outstanding!==0||i.bucket==='Review';
  case 'Returned':return i.return_count>0;
  case 'Pending cheque':return i.pending_cheques>0;
  default:return status(i)===filter;
 }
}
export function totals(invoices:Receivable[]){
 return {
  invoiced:sum(invoices.map(i=>i.total)),
  paid:sum(invoices.map(i=>i.paid)),
  returns:sum(invoices.map(i=>i.return_reduction)),
  outstanding:invoices.some(i=>i.bucket==='Review')?null:sum(invoices.map(i=>i.outstanding)),
  pending:sum(invoices.map(i=>i.pending_cheques))
 };
}
export function matchesSnapshot(i:Receivable,activity:{
 shopId:string;source:string;id:string;customerId:string|null;pending:number;events:Activity[];
},shopId:string){
 if(!activity||activity.shopId!==shopId||activity.source!==i.source||activity.id!==i.id||
    activity.customerId!==i.customer_id||activity.pending!==i.pending_cheques||!Array.isArray(activity.events))return false;
 const returns=activity.events.filter(e=>e.kind==='Sales return');
 return returns.length===i.return_count&&sum(returns.map(e=>e.amount))===i.return_reduction&&
  sum(activity.events.filter(e=>e.kind==='Payment').map(e=>e.amount))===i.paid;
}
