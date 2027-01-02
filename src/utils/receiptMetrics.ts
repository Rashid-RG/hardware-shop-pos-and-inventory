import type { SalesTransaction } from '../types';
import { readCheckoutPaymentSummary } from './mixedCheckout.ts';
import { sumMoney } from './invoiceTotals.ts';

export function invoiceSplit(t:SalesTransaction):[string,number][] {
  const summary=readCheckoutPaymentSummary(t.wholesaleMeta?.checkoutPaymentSummary,t.total);
  if(!summary)return [[t.paymentMethod,t.total]];
  const rows:[string,number][]=[['Cash',summary.cash],['Bank Transfer',summary.bankTransfer],
    ['Pending cheque',summary.pendingCheques],['Credit Account',summary.otherCredit]];
  return rows.filter(([,amount])=>amount>0);
}
export function arrangementLabel(t:SalesTransaction) {
  const rows=invoiceSplit(t);
  if(rows.length===1)return rows[0][0];
  return rows.map(([method,n])=>method+' '+n.toFixed(2)).join(' · ');
}
export function retainedByMethod(rows:{amount:number;paymentMethod:string;classification:string;itemRefund:number}[]){
  const totals=new Map<string,number>();
  for(const p of rows)if(p.classification==='Received'||p.classification==='Partially refunded'){
    totals.set(p.paymentMethod,sumMoney([totals.get(p.paymentMethod)||0,p.amount,-p.itemRefund]));
  }
  return [...totals.entries()];
}

// Only use evidence recorded at issue. A later collection may have changed paymentStatus.
export function issueAmounts(tx:SalesTransaction){
  const saved=tx.wholesaleMeta?.checkoutPaymentSummary;
  if(saved!==undefined){
    const split=readCheckoutPaymentSummary(saved,tx.total);
    if(split)return {...split,received:sumMoney([split.cash,split.bankTransfer])};
    return;
  }
  if(!Number.isFinite(tx.total)||tx.total<0)return;
  const credit=tx.paymentMethod==='Credit Account';
  // Versioned checkouts always save a split for mixed payments or cheques.
  // Older credit invoices may lack this evidence, even when marked paid later.
  if(credit?tx.wholesaleMeta?.lineMathVersion!==1:tx.paymentStatus!=='PAID')return;
  return {cash:tx.paymentMethod==='Cash'?tx.total:0,bankTransfer:tx.paymentMethod==='Bank Transfer'?tx.total:0,
    received:credit?0:tx.total,pendingCheques:0,otherCredit:credit?tx.total:0,outstandingAtIssue:credit?tx.total:0};
}

export const chargeNote='Transport and delivery are separate from the invoice total.';
export function savedCharges(tx:SalesTransaction){
  const read=(value:unknown)=>{
    if(value==null||value==='')return 0;
    const n=typeof value==='string'&&/^\d+(\.\d{1,2})?$/.test(value)?Number(value):value;
    return typeof n==='number'&&Number.isFinite(n)&&n>=0&&Math.round(n*100)/100===n?n:'Review';
  };
  return [read(tx.wholesaleMeta?.transportCharges),read(tx.wholesaleMeta?.deliveryCharges)] as const;
}
