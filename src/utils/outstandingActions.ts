type Bill={id:string;customer_id:string;customer_name:string;invoice_number:string;invoice_day:string;due_date:string|null;outstanding:number;bucket:string;recorded_sales_by?:string};
type Account={id:string;difference:number;unallocated_payments:number};
type Customer={id:string;creditLimit?:number;creditBalance?:number};
type Cheque={id:string;status:string;dueDate:string;amount:number};
export function addCalendarDays(day:string,days:number){const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function buildOutstandingActions<T extends Bill>({asOf,bills,accounts,customers,incoming,outgoing}:{asOf:string;bills:T[];accounts:Account[];customers:Customer[];incoming:Cheque[];outgoing:Cheque[]}){
 const reviewed=new Set(accounts.filter(a=>a.difference===0&&a.unallocated_payments===0).map(a=>a.id));
 const eligible=bills.filter(b=>b.outstanding>0&&b.bucket!=='Review'&&reviewed.has(b.customer_id)&&!!b.due_date);
 const overdue=eligible.filter(b=>b.due_date!<asOf),today=eligible.filter(b=>b.due_date===asOf),dueSoon=eligible.filter(b=>b.due_date!>=asOf&&b.due_date!<=addCalendarDays(asOf,3));
 const sum=(rows:T[])=>Math.round(rows.reduce((n,b)=>n+b.outstanding,0)*100)/100;
 return {overdue,today,dueSoon,overdueAmount:sum(overdue),todayAmount:sum(today),tasks:[...overdue,...today].sort((a,b)=>a.invoice_day.localeCompare(b.invoice_day)||a.id.localeCompare(b.id)),incomingDue:incoming.filter(c=>c.status==='Received'&&c.dueDate<=addCalendarDays(asOf,1)),outgoingDue:outgoing.filter(c=>c.status==='Issued'&&c.dueDate<=addCalendarDays(asOf,1)),overLimit:customers.filter(c=>Number(c.creditLimit)>0&&Number(c.creditBalance)>=Number(c.creditLimit))};
}

/** A preview, never a posting operation. Use integer cents and exclude unreconciled accounts. */
export function previewOldestFirst<T extends Bill>(bills:T[],customerId:string,amount:number,accounts:Account[]){
 if(!Number.isFinite(amount)||amount<=0||!Number.isSafeInteger(Math.round(amount*100))||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw Error('Enter a positive amount with at most two decimals.');
 if(!accounts.some(a=>a.id===customerId&&a.difference===0&&a.unallocated_payments===0))throw Error('Reconcile this customer account first.');
 const eligible=bills.filter(b=>b.customer_id===customerId&&b.outstanding>0&&b.bucket!=='Review').sort((a,b)=>a.invoice_day.localeCompare(b.invoice_day)||a.id.localeCompare(b.id));
 let remaining=Math.round(amount*100);const allocations=[];
 for(const bill of eligible){const cents=Math.min(remaining,Math.round(bill.outstanding*100));if(cents<=0)break;allocations.push({bill,amount:cents/100,balanceAfter:(Math.round(bill.outstanding*100)-cents)/100});remaining-=cents;}
 return {allocations,unallocated:remaining/100};
}
export function dueDateForecast<T extends Bill>(asOf:string,bills:T[],accounts:Account[]){
 const reconciled=new Set(accounts.filter(a=>a.difference===0&&a.unallocated_payments===0).map(a=>a.id));
 const rows=bills.filter(b=>b.outstanding>0&&b.bucket!=='Review'&&reconciled.has(b.customer_id));
 const sum=(r:T[])=>Math.round(r.reduce((n,b)=>n+b.outstanding,0)*100)/100;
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
  return {customerId:a.id,needsReview:a.difference!==0||a.unallocated_payments!==0,openAmount:sum(open.map(b=>b.outstanding)),overdueAmount:sum(overdue.map(b=>b.outstanding)),undatedAmount:sum(undated.map(b=>b.outstanding)),overdueCount:overdue.length,payments90:recent.length,collected90:sum(recent.map(p=>p.amount)),lastPayment:dates.at(-1)||null};
 }).sort((a,b)=>b.overdueAmount-a.overdueAmount||b.openAmount-a.openAmount||a.customerId.localeCompare(b.customerId));
}
