import React,{useState} from 'react';
import {customerPaymentBehaviour} from '../utils/outstandingActions';
import {ReportExportMenu} from './ReportExportMenu';
import type {StoreSettings,CustomerCreditPayment} from '../types';
import type {BusinessReport} from '../utils/businessReport';
type Bill=Parameters<typeof customerPaymentBehaviour>[1][number];
type Account=Parameters<typeof customerPaymentBehaviour>[3][number]&{name:string};
const money=(n:number)=>'Rs. '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
export default function PaymentBehaviourPanel({asOf,bills,accounts,payments,settings}:{asOf:string;bills:Bill[];accounts:Account[];payments:CustomerCreditPayment[];settings:StoreSettings}){
 const [search,setSearch]=useState(''),[limit,setLimit]=useState(25);
 const names=new Map(accounts.map(a=>[a.id,a.name]));
 const rows=customerPaymentBehaviour(asOf,bills,payments,accounts).filter(a=>(names.get(a.customerId)||'').toLowerCase().includes(search.trim().toLowerCase()));
 const report=():BusinessReport=>({title:'Customer payment behaviour',filename:'ars-payment-behaviour-'+asOf,period:'Current outstanding and recorded collections over the latest 90 calendar days ending '+asOf,headers:['Customer','Open bills (LKR)','Overdue (LKR)','No due date (LKR)','Payments in 90 days','Collected in 90 days (LKR)','Last payment in period','Review'],rows:rows.map(a=>[names.get(a.customerId)||a.customerId,a.openAmount,a.overdueAmount,a.undatedAmount,a.payments90,a.collected90,a.lastPayment||'None',a.needsReview?'Reconcile':'—']),moneyColumns:[1,2,3,5]});
 return <section className="rounded-xl border bg-white p-4 space-y-3"><h3 className="font-bold">Customer payment behaviour</h3><p className="text-xs text-slate-500">Observed payment activity, not a credit score. Current open accounts only. Unverified due dates are reported separately.</p><div className="flex flex-wrap gap-2"><input className="rounded border p-2 text-sm" placeholder="Search customer" value={search} onChange={e=>{setSearch(e.target.value);setLimit(25);}}/><ReportExportMenu report={report} settings={settings}/></div><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>{['Customer','Open bills','Overdue','No due date','Payments (90 days)','Collected (90 days)','Last payment','Review'].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead><tbody>{rows.slice(0,limit).map(a=><tr className="border-t" key={a.customerId}><td className="p-2">{names.get(a.customerId)}</td><td>{money(a.openAmount)}</td><td>{money(a.overdueAmount)}</td><td>{money(a.undatedAmount)}</td><td>{a.payments90}</td><td>{money(a.collected90)}</td><td>{a.lastPayment||'None'}</td><td>{a.needsReview?'Reconcile':'—'}</td></tr>)}</tbody></table></div>{rows.length>limit&&<button className="rounded border px-3 py-2 text-sm" onClick={()=>setLimit(n=>n+25)}>Show more</button>}</section>;
}
