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
