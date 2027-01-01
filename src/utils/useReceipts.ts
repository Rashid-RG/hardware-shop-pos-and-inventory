import {useState,useEffect,useMemo} from 'react';
import type {CustomerCreditPayment,SalesTransaction} from '../types';
import {useCustomerReturnHistory} from './customerReturnHistory';
import {classifyCollection,itemRefund,type ClearedCollectionEvidence} from './collectionHistory';

export function useReceipts(token:string|undefined,shop:string|undefined,invoices:SalesTransaction[],payments:CustomerCreditPayment[]){
  const needCheques=payments.some(p=>p.paymentMethod==='Cheque'&&p.shopId===shop);
  const {history,error}=useCustomerReturnHistory(payments.length?token:undefined,shop,invoices,payments);
  const [proof,setProof]=useState<{token:string;shop:string;payments:CustomerCreditPayment[];rows:ClearedCollectionEvidence[]}>();
  useEffect(()=>{
    if(!needCheques||!token||!shop)return;
    const c=new AbortController();
    fetch('/api/customer-cheques',{cache:'no-store',headers:{Authorization:'Bearer '+token,'X-Shop-Id':shop},signal:c.signal})
      .then(async r=>r.ok?await r.json():[]).catch(()=>[]).then(rows=>{
        if(!c.signal.aborted)setProof({token,shop,payments,rows:Array.isArray(rows)?rows:[]});
      });
    return ()=>c.abort();
  },[needCheques,token,shop,payments]);
  const cheques=proof&&proof.token===token&&proof.shop===shop&&proof.payments===payments?proof.rows:undefined;
  const rows=useMemo(()=>payments.filter(p=>p.shopId===shop).map(p=>({...p,
    classification:classifyCollection(p,invoices,history,cheques),itemRefund:itemRefund(p,history)
  })),[payments,invoices,shop,history,cheques]);
  return {rows,error,loading:!!(token&&payments.length&&!error&&(!history||needCheques&&!cheques))};
}
