import {useWorkCopy} from './WorkRecovery';
import {refundRecoveryState,preserveRefundRecovery,retireRefundRecovery,type RefundRecoveryMarker} from '../utils/refundRecovery';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import React,{useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {EditorDialogFrame} from './EditorDialogFrame';
import type {SalesTransaction} from '../types';

type Preview={invoiceId:string;invoiceNumber:string;total:number;refundAmount:number;debtToCancel:number;reviewFingerprint:string;destinations:{accountId:string;method:string;accountName:string;amount:number;clearedChequeAmount:number}[]};
const money=(n:number)=>'Rs. '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
export function MixedInvoiceRefundPanel({invoice,token,shopId,onRefresh,recoveryOnly=false}:{key?:string;invoice:SalesTransaction;token:string;shopId:string;onRefresh:()=>Promise<void>;recoveryOnly?:boolean}){
 const [preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false),[reason,setReason]=useState(''),[outcome,setOutcome]=useState<'idle'|'recorded'|'uncertain'>(()=>refundRecoveryState(shopId,invoice.id).state==='clear'?'idle':'uncertain');
 const [recordedStatus,setRecordedStatus]=useState('');
 const lock=useRef(false);
 const [reviewOpen,setReviewOpen]=useState(false);
  const finishInvoiceRefundDraft=useWorkCopy('Invoice refund',true,{reason,id:invoice.id},d=>{
    if(d.id!==invoice.id||outcome!=='idle'||recoveryOnly)return false;
    setReviewOpen(true);
    setReason(d.reason);
  });

 useWorkspaceBlocker(()=>lock.current||busy||reviewOpen);
 const dialogRef=useRef<HTMLDialogElement>(null);
 const dialogLabel=useId();
 const closeBlocked=busy||(outcome==='idle'&&confirmed);
 const closeReview=()=>{if(lock.current||closeBlocked)return;if(outcome==='idle'&&reason.trim()&&!window.confirm('Discard the unrecorded refund reason? No refund will be submitted.'))return;setReviewOpen(false);if(outcome==='idle')setReason('');};
 useEffect(()=>{
  if(!reviewOpen)return;
  const dialog=dialogRef.current;
  if(!dialog)return;
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  dialog.showModal();
  return ()=>{if(dialog.open)dialog.close();if(previous?.isConnected)previous.focus();};
 },[reviewOpen]);
 const url='/api/transactions/'+encodeURIComponent(invoice.id);
 const headers={Authorization:'Bearer '+token,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 const check=async()=>{
  if(lock.current||outcome!=='idle'||recoveryOnly)return;
  if(refundRecoveryState(shopId,invoice.id).state!=='clear'){setOutcome('uncertain');setError('Saved refund review requires reconciliation. Do not return funds again.');return;}
  lock.current=true;setBusy(true);setError('');setPreview(null);setConfirmed(false);
  try{
   const response=await fetch(url+'/mixed-refund-preview',{headers,cache:'no-store'});
   const data=await response.json();
   if(!response.ok)throw Error(data.error||'Unable to check refund.');
   const cents=(n:number)=>Math.round(n*100);
   if(data.invoiceId!==invoice.id||data.invoiceNumber!==invoice.invoiceNumber||data.total!==invoice.total||!Number.isFinite(data.refundAmount)||data.refundAmount<=0||!Number.isFinite(data.debtToCancel)||data.debtToCancel<0||cents(data.refundAmount)+cents(data.debtToCancel)!==cents(invoice.total)||typeof data.reviewFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(data.reviewFingerprint)||!Array.isArray(data.destinations)||data.destinations.length<1||data.destinations.length>500||data.destinations.some((d:any)=>!['Cash','Bank Transfer'].includes(d.method)||typeof d.accountId!=='string'||!d.accountId||typeof d.accountName!=='string'||!Number.isFinite(d.amount)||d.amount<=0||!Number.isFinite(d.clearedChequeAmount)||d.clearedChequeAmount<0||d.clearedChequeAmount>d.amount||(d.method==='Cash'&&d.clearedChequeAmount!==0))||new Set(data.destinations.map((d:any)=>d.accountId)).size!==data.destinations.length||data.destinations.reduce((n:number,d:any)=>n+cents(d.amount),0)!==cents(data.refundAmount))throw Error('Invoice refund details changed. Refresh customer records.');
   setPreview(data);
  }catch(e){setError(e instanceof Error?e.message:'Unable to check refund.');}finally{lock.current=false;setBusy(false);}
 };
 const submit=async()=>{
  if(lock.current||!preview||!confirmed||outcome!=='idle'||recoveryOnly)return;
  lock.current=true;setBusy(true);setError('');
  const marker:RefundRecoveryMarker={schema:1,shopId,invoiceId:invoice.id,fingerprint:preview.reviewFingerprint,createdAt:new Date().toISOString()};
  try{
   if(!preserveRefundRecovery(window.localStorage,marker)){setOutcome('uncertain');setError('Unable to safely preserve the refund review. Nothing submitted from this attempt. Reconcile funds before further action.');return;}
   const response=await fetch(url+'/refund',{method:'POST',headers,body:JSON.stringify({reason:reason.trim()||'Mixed invoice refund',refundFundsConfirmed:true,refundReviewFingerprint:preview.reviewFingerprint})});
   const data=await response.json();
   if(response.ok&&data.id===invoice.id&&data.status==='Refunded'){finishInvoiceRefundDraft();setOutcome('recorded');setPreview(null);setConfirmed(false);try{if(!retireRefundRecovery(window.localStorage,marker))setError('Refund recorded; saved review marker requires reconciliation.');await onRefresh();}catch{setError('Refund recorded. Refresh customer records to see updated balances.');}return;}
   // A rejected request is not an instruction to send money again. Require
   // a fresh check and human reconciliation even after an HTTP error.
   setOutcome('uncertain');setPreview(null);setConfirmed(false);setError(data.error||'Refund could not be confirmed. Check recorded status before another attempt.');
  }catch{setOutcome('uncertain');setPreview(null);setConfirmed(false);setError('Refund result could not be confirmed. Do not pay or submit again before checking the invoice status.');}
  finally{lock.current=false;setBusy(false);}
 };
 const verifyRecordedStatus=async()=>{
  if(lock.current)return;lock.current=true;setBusy(true);setRecordedStatus('');setError('');
  try{
   const response=await fetch(url+'/refund-status',{headers,cache:'no-store'});const data=await response.json();
   if(!response.ok||data.shopId!==shopId||data.invoiceId!==invoice.id||data.invoiceNumber!==invoice.invoiceNumber||!['Completed','Refunded'].includes(data.status))throw Error('Recorded status could not be verified.');
   setRecordedStatus(data.status);
   if(data.status==='Refunded'){const saved=refundRecoveryState(shopId,invoice.id);if(saved.marker&&window.confirm('The database records this invoice as refunded. Have you independently reconciled the actual funds and accounting entries? Acknowledging clears only this device warning and does not post or transfer money.')){if(!retireRefundRecovery(window.localStorage,saved.marker))throw Error('Saved review changed or could not be cleared.');finishInvoiceRefundDraft();setOutcome('recorded');}}
   await onRefresh();
  }catch(e){setError(e instanceof Error?e.message:'Unable to verify refund status.');}finally{lock.current=false;setBusy(false);}
 };
 return <section className="mt-3 rounded-xl border border-slate-300 bg-white p-4" aria-label="Mixed invoice cancellation">
  <h4 className="font-bold text-slate-900">Full collected-invoice refund</h4>
  <p className="mt-1 text-xs text-slate-600">Verified cash, bank and cleared-cheque collections. Pending cheques must be resolved first. Cleared-cheque refunds are returned through the original receiving bank; cheque history remains cleared. This records a refund; it does not transfer money.</p>
  <button type="button" disabled={busy} onClick={()=>setReviewOpen(true)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">{outcome==='idle'?(preview?'Continue refund review':'Open refund review'):'Review refund status'}</button>
  {outcome==='uncertain'&&<p role="status" className="mt-2 text-xs font-bold text-amber-800">Refund outcome uncertain. Do not repeat the refund; reconcile the recorded invoice.</p>}
  {outcome==='recorded'&&<p role="status" className="mt-2 text-xs font-bold text-emerald-800">Refund recorded. Do not issue another payment.</p>}
  {reviewOpen&&createPortal(<dialog ref={dialogRef} aria-labelledby={dialogLabel} onCancel={event=>{event.preventDefault();closeReview();}} className="m-auto w-[min(96vw,56rem)] max-h-[94dvh] overflow-visible rounded-2xl bg-transparent p-0 backdrop:bg-slate-950/65">
   <EditorDialogFrame title="Review full invoice refund" subtitle={invoice.invoiceNumber+' · '+invoice.customerName} section="Sales returns" closeLabel="Close refund review" busy={closeBlocked} onClose={closeReview}>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 text-sm">
      <h3 id={dialogLabel} className="font-bold text-slate-900">Recorded invoice {invoice.invoiceNumber}</h3>
      <p className="mt-1 text-slate-600">Original invoice total: {money(invoice.total)}. Review the original receiving accounts and actual funds returned before recording cancellation.</p>
      <p className="mt-2 rounded-lg border bg-slate-50 p-3 text-xs text-slate-700">This operation records a full refund and restores stock. It does not transfer money. Pending cheques must be resolved first.</p>
  {outcome==='idle'&&!preview&&!recoveryOnly&&<button type="button" disabled={busy} onClick={()=>void check()} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">{busy?'Checking…':'Check refund eligibility'}</button>}
  {preview&&outcome==='idle'&&!recoveryOnly&&<div className="mt-3 space-y-3">
   <dl className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm">{preview.destinations.map(d=><div className="flex justify-between gap-2" key={d.accountId}><dt>{d.method} · {d.accountName}{d.clearedChequeAmount>0&&<span className="block text-xs text-slate-500">Includes cleared cheque: {money(d.clearedChequeAmount)}</span>}</dt><dd className="font-semibold">{money(d.amount)}</dd></div>)}<div className="flex justify-between border-t pt-2 font-bold"><dt>Actual funds to return</dt><dd>{money(preview.refundAmount)}</dd></div><div className="flex justify-between"><dt>Unpaid credit to cancel</dt><dd>{money(preview.debtToCancel)}</dd></div></dl>
   <p className="text-xs text-slate-600">This check is not a reservation or a guarantee of final posting. The server rechecks stock, funds, cheques and accounting when saving.</p>
   <label className="block text-sm">Reason (optional)<input maxLength={350} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"/></label>
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} className="mt-1"/><span>I confirm that these exact cash/bank amounts have actually been returned to the customer. Record the full invoice cancellation and restore stock.</span></label>
   {confirmed&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Funds are marked as already returned. Record the confirmed refund; do not issue another payment. Clear the confirmation only if funds have not actually been returned.</p>}
  </div>}
  {outcome==='recorded'&&<p role="status" className="mt-3 text-sm font-bold text-emerald-800">Refund recorded successfully. Do not issue another payment.</p>}
  {outcome==='uncertain'&&<p role="status" className="mt-3 text-sm font-bold text-amber-800">Check invoice status and reconcile any funds already returned. Do not repeat the refund.</p>}
  {(outcome!=='idle'||recoveryOnly)&&<><button type="button" disabled={busy} onClick={()=>void verifyRecordedStatus()} className="mt-2 rounded-lg border px-3 py-2 text-sm">Check recorded refund status</button>{recordedStatus&&<p role="status" className="mt-2 text-sm">Recorded invoice status: {recordedStatus}. {recordedStatus==='Completed'?'No completed refund confirmed. Keep the saved warning and obtain administrator reconciliation; do not repeat payment or submit again.':'Verify actual funds and accounting independently.'}</p>}</>}
  {error&&<p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </div>
    <footer className="shrink-0 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white p-4">
      <button type="button" disabled={closeBlocked} onClick={closeReview} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">Close review</button>
      {preview&&outcome==='idle'&&!recoveryOnly&&<><button type="button" disabled={busy||confirmed} onClick={()=>{setPreview(null);setConfirmed(false);setError('');}} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Cancel review</button><button type="button" disabled={!confirmed||busy} onClick={()=>void submit()} className="rounded-lg bg-rose-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{busy?'Recording…':'Record confirmed refund'}</button></>}
    </footer>
   </EditorDialogFrame>
  </dialog>,document.body)}
 </section>;
}
