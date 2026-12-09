import {sumMoney} from './invoiceTotals.ts';
type Bill={id:string;customer_id:string;customer_name:string;invoice_number:string;invoice_day:string;due_date:string|null;outstanding:number;bucket:string;recorded_sales_by?:string};
type Account={id:string;difference:number;unallocated_payments:number;requires_review?:boolean;pending_cheques?:number};
const reconciledAccount=(a:Account)=>!a.requires_review&&a.difference===0&&a.unallocated_payments===0;
const collectionReady=(a:Account)=>reconciledAccount(a)&&(a.pending_cheques??0)===0;
type Customer={id:string;creditLimit?:number;creditBalance?:number};
type Cheque={id:string;status:string;dueDate:string;amount:number};
export function addCalendarDays(day:string,days:number){const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function buildOutstandingActions<T extends Bill>({asOf,bills,accounts,customers,incoming,outgoing}:{asOf:string;bills:T[];accounts:Account[];customers:Customer[];incoming:Cheque[];outgoing:Cheque[]}){
 const reviewed=new Set(accounts.filter(collectionReady).map(a=>a.id));
 const eligible=bills.filter(b=>b.outstanding>0&&b.bucket!=='Review'&&reviewed.has(b.customer_id)&&!!b.due_date);
 const overdue=eligible.filter(b=>b.due_date!<asOf),today=eligible.filter(b=>b.due_date===asOf),dueSoon=eligible.filter(b=>b.due_date!>=asOf&&b.due_date!<=addCalendarDays(asOf,3));
 const sum=(rows:T[])=>sumMoney(rows.map(b=>b.outstanding));
 return {overdue,today,dueSoon,overdueAmount:sum(overdue),todayAmount:sum(today),tasks:[...overdue,...today].sort((a,b)=>a.invoice_day.localeCompare(b.invoice_day)||a.id.localeCompare(b.id)),incomingDue:incoming.filter(c=>c.status==='Received'&&c.dueDate<=addCalendarDays(asOf,1)),outgoingDue:outgoing.filter(c=>c.status==='Issued'&&c.dueDate<=addCalendarDays(asOf,1)),overLimit:customers.filter(c=>Number(c.creditLimit)>0&&Number(c.creditBalance)>=Number(c.creditLimit))};
}

/** A preview, never a posting operation. Use integer cents and exclude unreconciled accounts. */
export function previewOldestFirst<T extends Bill>(bills:T[],customerId:string,amount:number,accounts:Account[]){
 if(!Number.isFinite(amount)||amount<=0||!Number.isSafeInteger(Math.round(amount*100))||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw Error('Enter a positive amount with at most two decimals.');
 const account=accounts.find(a=>a.id===customerId);
 if(!account||!reconciledAccount(account)||bills.some(b=>b.customer_id===customerId&&b.bucket==='Review'))throw Error('Reconcile this customer account first.');
 if((account.pending_cheques??0)!==0)throw Error('Resolve pending customer cheques before FIFO allocation.');
 const eligible=bills.filter(b=>b.customer_id===customerId&&b.outstanding>0&&b.bucket!=='Review').sort((a,b)=>a.invoice_day.localeCompare(b.invoice_day)||a.id.localeCompare(b.id));
 let remaining=Math.round(amount*100);const allocations=[];
 for(const bill of eligible){const cents=Math.min(remaining,Math.round(bill.outstanding*100));if(cents<=0)break;allocations.push({bill,amount:cents/100,balanceAfter:(Math.round(bill.outstanding*100)-cents)/100});remaining-=cents;}
 return {allocations,unallocated:remaining/100};
}
export function dueDateForecast<T extends Bill>(asOf:string,bills:T[],accounts:Account[]){
 const reconciled=new Set(accounts.filter(reconciledAccount).map(a=>a.id));
 const rows=bills.filter(b=>b.outstanding>0&&b.bucket!=='Review'&&reconciled.has(b.customer_id));
 const sum=(r:T[])=>sumMoney(r.map(b=>b.outstanding));
 const next7=addCalendarDays(asOf,7),next30=addCalendarDays(asOf,30);
 return {overdue:sum(rows.filter(b=>b.due_date&&b.due_date<asOf)),next7:sum(rows.filter(b=>b.due_date&&b.due_date>=asOf&&b.due_date<=next7)),days8to30:sum(rows.filter(b=>b.due_date&&b.due_date>next7&&b.due_date<=next30)),later:sum(rows.filter(b=>b.due_date&&b.due_date>next30)),unknown:sum(rows.filter(b=>!b.due_date))};
}

type PaymentObservation={customerId:string;date:string;amount:number};
export function customerPaymentBehaviour(asOf:string,bills:Bill[],payments:PaymentObservation[],accounts:Account[]){
 const start=addCalendarDays(asOf,-89),sum=(values:number[])=>Math.round(values.reduce((n,x)=>n+x,0)*100)/100;
 return accounts.map(a=>{
  const open=bills.filter(b=>b.customer_id===a.id&&b.outstanding>0&&b.bucket!=='Review');
  const overdue=open.filter(b=>b.due_date&&b.due_date<asOf),undated=open.filter(b=>!b.due_date);
  const recent=payments.filter(p=>p.customerId===a.id&&p.date.slice(0,10)>=start&&p.date.slice(0,10)<=asOf&&Number.isFinite(p.amount)&&p.amount>0);
  const dates=recent.map(p=>p.date.slice(0,10)).sort();
  return {customerId:a.id,needsReview:!reconciledAccount(a),openAmount:sum(open.map(b=>b.outstanding)),overdueAmount:sum(overdue.map(b=>b.outstanding)),undatedAmount:sum(undated.map(b=>b.outstanding)),overdueCount:overdue.length,payments90:recent.length,collected90:sum(recent.map(p=>p.amount)),lastPayment:dates.at(-1)||null};
 }).sort((a,b)=>b.overdueAmount-a.overdueAmount||b.openAmount-a.openAmount||a.customerId.localeCompare(b.customerId));
}

/** Transparent historical run-rate scenarios, not guaranteed future receipts. */
export function collectionRunRate(asOf:string,bills:Bill[],payments:PaymentObservation[],accounts:Account[]){
 const eligible=new Set(accounts.filter(collectionReady).map(a=>a.id));
 const available=Math.round(bills.filter(b=>eligible.has(b.customer_id)&&b.outstanding>0&&b.bucket!=='Review').reduce((n,b)=>n+b.outstanding*100,0));
 const cutoff=addCalendarDays(asOf,-90),end=addCalendarDays(asOf,-1);
 const observed=payments.filter(p=>eligible.has(p.customerId)&&p.date.slice(0,10)>=cutoff&&p.date.slice(0,10)<=end&&Number.isFinite(p.amount)&&p.amount>0);
 const periods=[0,1,2].map(i=>{const from=addCalendarDays(cutoff,i*30),to=addCalendarDays(from,29);return Math.round(observed.filter(p=>p.date.slice(0,10)>=from&&p.date.slice(0,10)<=to).reduce((n,p)=>n+p.amount*100,0));});
 const days=new Set(observed.map(p=>p.date.slice(0,10))).size;
 const sufficient=days>=3&&periods.every(p=>p>0);
 const scenario=(rate:number,horizon:number)=>Math.min(available,Math.round(rate*horizon/30))/100;
 const sorted=[...periods].sort((a,b)=>a-b);
 return {available:available/100,periods:periods.map(n=>n/100),days,sufficient,seven:sufficient?{low:scenario(sorted[0],7),base:scenario(sorted[1],7),high:scenario(sorted[2],7)}:null,thirty:sufficient?{low:scenario(sorted[0],30),base:scenario(sorted[1],30),high:scenario(sorted[2],30)}:null};
}
