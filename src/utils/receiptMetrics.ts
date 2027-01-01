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
