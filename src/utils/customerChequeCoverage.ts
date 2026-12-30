import type {CustomerCreditPayment} from '../types';
import type {ClearedCollectionEvidence} from './collectionHistory';
import {validStoredMoney,sumMoney} from './invoiceTotals.ts';

export type CustomerChequeRow=ClearedCollectionEvidence & {
  id:string;shopId:string;customerId:string;chequeNumber:string;issuingBank:string;
  depositAccountName?:string|null;bouncedDate?:string|null;returnedDate?:string|null;cancelledDate?:string|null;
  refundedAmount?:number|null;refundReviewRequired?:boolean;refundDate?:string|null;
  dueDate:string;receivedDate:string;depositedDate?:string|null;bounceReason?:string|null;clearedDate?:string|null;historicalBillId?:string|null;historicalBillNumber?:string|null;
};
export const pendingCheque=(q:ClearedCollectionEvidence)=>q.status==='Received'||q.status==='Deposited';

export function customerChequeRows(raw:unknown,shopId:string,customerId?:string):CustomerChequeRow[] {
  if(!shopId||customerId===''||!Array.isArray(raw))throw Error('Missing cheque scope');
  const seen=new Set<string>();
  const day=(d:string)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const rows=raw.filter(q=>{
    if(q?.shopId!==shopId||!q.customerId)throw Error('Cheque scope mismatch');
    if(customerId!==undefined&&q.customerId!==customerId)return false;
    if(![q.id,q.chequeNumber,q.issuingBank].every(v=>typeof v==='string'&&v.trim())||seen.has(q.id)
      ||!validStoredMoney(q.amount)||q.amount<=0||!day(q.dueDate)||!day(q.receivedDate)
      ||!['Received','Deposited','Cleared','Bounced','Returned','Cancelled'].includes(q.status)
      ||(pendingCheque(q)&&q.paymentId)||q.invoiceId&&q.historicalBillId)throw Error('Check cheque records');
    seen.add(q.id);
    return true;
  });
  return rows.sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.id.localeCompare(b.id));
}

// Pending coverage is for planning only. Do not adjust debt or available credit.
export function chequeCoverage(rows:CustomerChequeRow[],balance:number,invoiceId?:string){
  const pending=rows.filter(q=>pendingCheque(q)&&(invoiceId===undefined||q.invoiceId===invoiceId&&!q.historicalBillId));
  const total=sumMoney(pending.map(q=>q.amount));
  const delta=Math.round(balance*100)-Math.round(total*100);
  return {pending,total,uncovered:Math.max(0,delta)/100,excess:Math.max(0,-delta)/100};
}

export function receiptCheque(p:CustomerCreditPayment,rows?:readonly ClearedCollectionEvidence[]){
  if(p.paymentMethod!=='Cheque'||!p.shopId||!p.customerId||!p.id)return;
  const hits=rows?.filter(q=>q.shopId===p.shopId&&q.paymentId===p.id);
  if(hits?.length!==1)return;
  const q=hits[0] as Partial<CustomerChequeRow>;
  if(q.status!=='Cleared'||q.clearanceReviewRequired!==false||q.customerId!==p.customerId||
    (p.invoiceId??null)!==(q.invoiceId??null)||q.amount!==p.amount||
    typeof q.chequeNumber!=='string'||typeof q.issuingBank!=='string')return;
  return {number:q.chequeNumber,bank:q.issuingBank,deposited:q.depositedDate,day:q.clearedDate||String(p.date).slice(0,10)};
}
export function chequeLabel(p:CustomerCreditPayment,rows?:readonly ClearedCollectionEvidence[]){
  const q=receiptCheque(p,rows);
  return q?'#'+q.number+' · '+q.bank:'';
}

// Only suppress the exact automatic memo when the linked cheque is verified.
export function collectionNote(note:string|undefined|null,q?:{number:string;bank:string}){
  return q&&note?.trim()==='Cheque '+q.number+' / '+q.bank?'':note?.trim();
}
export function chequeState(q:CustomerChequeRow,today:string){
  if(q.clearanceReviewRequired)return 'Review clearance';
  if(q.status==='Received')return q.dueDate>today?'Received · Post-dated':'Received · Due now';
  return q.status;
}
