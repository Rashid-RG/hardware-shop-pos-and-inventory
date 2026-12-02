import {useEffect,useState} from 'react';
import type {SalesTransaction,CustomerCreditPayment} from '../types';
export type CustomerReturnHistory={shopId:string;returns:{id:string;shopId:string;customerId:string;invoiceId:string;date:string;reason:string;receivableReduction:number;total:number;customerCredit:number}[];refunds:{id:string;shopId:string;customerId:string;invoiceId:string;paymentId:string;date:string;amount:number}[]};
const validDay=(d:unknown)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const money=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.0001;
export function validateCustomerReturnHistory(data:any,shopId:string):CustomerReturnHistory{
 if(data?.shopId!==shopId||!Array.isArray(data.returns)||!Array.isArray(data.refunds))throw Error('Invalid customer return history.');
 const valid=(r:any)=>r&&r.shopId===shopId&&[r.id,r.customerId,r.invoiceId].every(x=>typeof x==='string'&&x.length>0)&&validDay(r.date);
 if(data.returns.some((r:any)=>!valid(r)||!money(r.total)||!money(r.receivableReduction)||!money(r.customerCredit)||r.total<=0||Math.round(r.total*100)!==Math.round(r.receivableReduction*100)+Math.round(r.customerCredit*100)||r.customerCredit!==0||typeof r.reason!=='string')||new Set(data.returns.map((r:any)=>r.id)).size!==data.returns.length)throw Error('Posted sales returns require reconciliation.');
 if(data.refunds.some((r:any)=>!valid(r)||typeof r.paymentId!=='string'||!r.paymentId||!money(r.amount)||r.amount<=0)||new Set(data.refunds.map((r:any)=>r.paymentId)).size!==data.refunds.length||new Set(data.refunds.map((r:any)=>r.id)).size!==data.refunds.length)throw Error('Collection refunds require reconciliation.');
 return data;
}
export function invoiceReturnReduction(invoice:SalesTransaction,history?:CustomerReturnHistory){
 return (history?.returns||[]).filter(r=>r.shopId===invoice.shopId&&r.invoiceId===invoice.id&&r.customerId===invoice.customerId).reduce((sum,r)=>sum+Math.round(r.receivableReduction*100),0)/100;
}
export function useCustomerReturnHistory(token:string|undefined,shopId:string|undefined,invoices:SalesTransaction[],payments:CustomerCreditPayment[]){
 const [snapshot,setSnapshot]=useState<{token:string;shopId:string;invoices:SalesTransaction[];payments:CustomerCreditPayment[];history?:CustomerReturnHistory;error:string}|null>(null);
 useEffect(()=>{
  if(!token||!shopId)return;
  const controller=new AbortController();
  fetch('/api/customer-return-history',{headers:{Authorization:'Bearer '+token,'X-Shop-Id':shopId},cache:'no-store',signal:controller.signal}).then(async response=>{
   const data=await response.json();if(!response.ok)throw Error(data.error||'Customer return history unavailable.');
   const history=validateCustomerReturnHistory(data,shopId);
   for(const r of history.returns){
    const invoice=invoices.find(i=>i.id===r.invoiceId&&i.shopId===shopId&&i.customerId===r.customerId);
    if(!invoice||invoice.status!=='Completed'||invoice.paymentMethod!=='Credit Account')throw Error('Sales return history changed. Refresh customer records.');
   }
   for(const r of history.refunds){
    const p=payments.find(p=>p.id===r.paymentId&&p.shopId===shopId&&p.customerId===r.customerId&&p.invoiceId===r.invoiceId);
    const i=invoices.find(i=>i.id===r.invoiceId&&i.shopId===shopId&&i.customerId===r.customerId);
    if(!p||!i||i.status!=='Refunded'||Math.round(p.amount*100)!==Math.round(r.amount*100))throw Error('Refund history changed. Refresh customer records.');
   }
   if(!controller.signal.aborted)setSnapshot({token,shopId,invoices,payments,history,error:''});
  }).catch(e=>{if(!controller.signal.aborted)setSnapshot({token,shopId,invoices,payments,error:e.message||'Return history unavailable.'});});
  return()=>controller.abort();
 },[token,shopId,invoices,payments]);
 return snapshot&&snapshot.token===token&&snapshot.shopId===shopId&&snapshot.invoices===invoices&&snapshot.payments===payments?snapshot:{history:undefined,error:''};
}
