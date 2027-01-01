import {TaskLink,useTask,useListState} from './WorkflowLinks';
import {useResumeForm} from './WorkspaceResume';
import {useDraftParent,useWorkCopy} from './WorkRecovery';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import { WizardProgress, WizardNavigation } from './WizardNavigation';
import { EditorDialogFrame } from './EditorDialogFrame';
import LandedCostApprovalPanel from './LandedCostApprovalPanel';
import { reportDay } from '../utils/reporting';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';
import React,{useEffect,useState,useRef} from 'react';
import {createPortal} from 'react-dom';
import {Ship,PackageCheck,Plus,RefreshCcw,ShieldCheck} from 'lucide-react';
import PartialReceiptPanel from './PartialReceiptPanel';
import type {PurchaseOrder,Role,StoreSettings} from '../types';

type Shipment = {
 id:string; shop_id:string; purchase_order_id:string; shipment_reference:string;
 container_number:string; origin_country:string; eta_date:string|null;
 invoice_currency:string; exchange_rate_lkr:string; freight_lkr:string; customs_lkr:string;
 clearance_lkr:string; notes:string; status:string; po_number:string; supplier_name:string;
};
type Props={taxConfig?:StoreSettings;authToken:string;shopId:string;currentRole:Role;purchaseOrders:PurchaseOrder[];onRefreshDb:()=>void;mode:'shipments'|'receiving'};
export default function ImportShipmentView({taxConfig,authToken,shopId,currentRole,purchaseOrders,onRefreshDb,mode}:Props){
 const [rows,setRows]=useState<Shipment[]>([]);
 const [loading,setLoading]=useState(false);
 const [costReview,setCostReview]=useState<{id:string;reference:string;shopId:string}|null>(null);
 const [receivingPo,setReceivingPo]=useState<{id:string;number:string}|null>(null);
 const [saving,setSaving]=useState(false);
 const registrationLock=useRef(false);
 const [registerOpen,setRegisterOpen]=useState(false);
 const [shipmentStep,setShipmentStep]=useState(0);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [search,setSearch]=useListState<string>('ImportShipmentView/search','');
 const [showAll,setShowAll]=useState(false);
 const [statusFilter,setStatusFilter]=useListState<string>('ImportShipmentView/statusFilter','');
 const [etaFrom,setEtaFrom]=useListState<string>('ImportShipmentView/etaFrom','');
 const [etaTo,setEtaTo]=useListState<string>('ImportShipmentView/etaTo','');
 const request=useTask();
 const [orderFocus,setOrderFocus]=useListState<string>('shipment-order','');
 const focus=purchaseOrders.find(po=>po.shopId===shopId&&po.id===orderFocus);
 const [loaded,setLoaded]=useState(false);
 useEffect(()=>{
   if(!request)return;
   setOrderFocus(request.orderId||'');setSearch(request.reference||'');setStatusFilter('');setEtaFrom('');setEtaTo('');setShowAll(false);
 },[request]);
 const [form,setForm]=useState({purchaseOrderId:'',shipmentReference:'',containerNumber:'',etaDate:'',
   currency:'CNY',exchangeRateLkr:'',freightLkr:'0',customsLkr:'0',clearanceLkr:'0',notes:''});
 const shipmentDirty=!!((form.purchaseOrderId&&form.purchaseOrderId!==focus?.id)||form.shipmentReference||form.containerNumber||form.etaDate||form.currency!=='CNY'||form.exchangeRateLkr||form.freightLkr!=='0'||form.customsLkr!=='0'||form.clearanceLkr!=='0'||form.notes);
 useResumeForm(registerOpen&&shipmentDirty?{form,shipmentStep}:null,saved=>{
   if(mode!=='shipments'||!['Super Admin','Store Manager'].includes(currentRole))return;
   if(saved.form.purchaseOrderId&&!purchaseOrders.some(p=>p.shopId===shopId&&p.id===saved.form.purchaseOrderId&&['Pending','Ordered'].includes(p.status)))return;
   setForm(saved.form);setShipmentStep(saved.shipmentStep);setRegisterOpen(true);
 },saving);
 useDraftParent('Stock receipt',d=>{
   const row=rows.find(r=>r.purchase_order_id===d.poId);
   if(!row||mode!=='receiving'||!['In Transit','Partially Received'].includes(row.status))return false;
   setReceivingPo({id:row.purchase_order_id,number:row.po_number});return true;
 });
 useDraftParent('Landed cost',d=>{
   const row=rows.find(r=>r.id===d.id);
   if(!row||mode!=='shipments'||!['Super Admin','Store Manager'].includes(currentRole))return false;
   setCostReview({id:row.id,reference:row.shipment_reference,shopId});return true;
 });
  const finishShipmentDraft=useWorkCopy('Shipment',registerOpen,{form},undefined,false,shipmentDirty);

 useWorkspaceBlocker(()=>registrationLock.current||saving||registerOpen);
 const closeRegistration=()=>{
  if(registrationLock.current||saving)return;
  if(shipmentDirty&&!window.confirm('Discard unrecorded shipment details? No shipment will be registered.'))return;
  setRegisterOpen(false);setShipmentStep(0);setForm({purchaseOrderId:'',shipmentReference:'',containerNumber:'',etaDate:'',currency:'CNY',exchangeRateLkr:'',freightLkr:'0',customsLkr:'0',clearanceLkr:'0',notes:''});
 };
 useEffect(()=>{if(!registerOpen)return;const handler=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented||event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;event.preventDefault();closeRegistration();};document.addEventListener('keydown',handler);return()=>document.removeEventListener('keydown',handler);});
 const fetchWithAuth=(url:string,options:RequestInit={})=>fetch(url,{
   ...options,headers:{Authorization:`Bearer ${authToken}`,'X-Shop-Id':shopId,'Content-Type':'application/json',...options.headers}
 });
 const refresh=async()=>{
   setLoaded(false);setLoading(true);setError('');
   try {const response=await fetchWithAuth('/api/ars/import-shipments');const data=await response.json();
     if(!response.ok||!Array.isArray(data))throw Error(data.error||'Failed to load shipments');setRows(data);setLoaded(true);
   }catch(e:any){setError(e.message||'Unable to load shipments');}
   finally{setLoading(false);}
 };
 useEffect(()=>{void refresh();},[authToken,shopId]);
 const add=async(event:React.FormEvent)=>{
   event.preventDefault();if(registrationLock.current||loading||shipmentStep!==2)return;if(registrationIssue){setError(registrationIssue);return;}registrationLock.current=true;setSaving(true);setError('');setNotice('');
   try{const response=await fetchWithAuth('/api/ars/import-shipments',{method:'POST',body:JSON.stringify({...form,shipmentReference:form.shipmentReference.trim(),containerNumber:form.containerNumber.trim()})});
     const data=await response.json();if(!response.ok)throw Error(data.error||'Could not register shipment');
     finishShipmentDraft();setNotice('Shipment registered. Stock has NOT been changed.');
     setRegisterOpen(false);
     setForm({purchaseOrderId:'',shipmentReference:'',containerNumber:'',etaDate:'',currency:'CNY',exchangeRateLkr:'',freightLkr:'0',customsLkr:'0',clearanceLkr:'0',notes:''});
     await refresh();
   }catch(e:any){setError(e.message||'Unable to register shipment');}finally{registrationLock.current=false;setSaving(false);}
 };
 const openOrders=purchaseOrders.filter(po=>po.shopId===shopId&&['Pending','Ordered'].includes(po.status)&&!rows.some(row=>row.purchase_order_id===po.id));
 const proposal=request?.task==='shipment'&&request.orderId===orderFocus?request.estimate:undefined;
 const selectedOrder=openOrders.find(po=>po.id===form.purchaseOrderId);
 const charges=[form.freightLkr,form.customsLkr,form.clearanceLkr];
 const validCharges=charges.every(v=>v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=0&&Number.isSafeInteger(Math.round(Number(v)*100))&&Math.abs(Number(v)*100-Math.round(Number(v)*100))<1e-6);
 const totalCharges=charges.reduce((sum,v)=>sum+Math.round(Number(v)*100),0)/100;
 const rate=Number(form.exchangeRateLkr);
 const registrationIssue=!selectedOrder?'Select an eligible purchase order.':!form.shipmentReference.trim()?'Enter a shipment reference.':!Number.isFinite(rate)||rate<0.000001?'Enter the recorded exchange rate.':form.currency==='LKR'&&rate!==1?'LKR exchange rate must be 1.':!validCharges||!Number.isSafeInteger(Math.round(totalCharges*100))?'Enter valid non-negative charges with at most two decimal places.':'';
 const shipmentStepIssue=shipmentStep===0?(!selectedOrder?'Select an eligible purchase order.':!form.shipmentReference.trim()?'Enter a shipment reference.':''):registrationIssue;
 const advanceShipment=()=>{if(saving||loading||shipmentStepIssue)return;setShipmentStep(n=>Math.min(2,n+1));};
 const format=(value:any)=>Number(value||0).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const hasActiveFilters=Boolean(orderFocus||search.trim()||statusFilter||etaFrom||etaTo);
 const linked=rows.find(row=>row.purchase_order_id===orderFocus);
 const visibleRows=rows.filter(row=>{
   if(orderFocus&&row.purchase_order_id!==orderFocus)return false;
   const statusAllowed = !statusFilter
     ? mode==='shipments'||['In Transit','Partially Received'].includes(row.status)
     : statusFilter==='All'||row.status===statusFilter;
   const matchesSearch=[row.shipment_reference,row.po_number,row.supplier_name,row.container_number,row.origin_country,row.status]
     .some(value=>String(value||'').toLowerCase().includes(search.trim().toLowerCase()));
   const eta=reportDay(row.eta_date||'');
   const matchesDate=(!etaFrom||(eta&&eta>=etaFrom))&&(!etaTo||(eta&&eta<=etaTo));
   return statusAllowed&&matchesSearch&&matchesDate;
 });
 const shipmentReport=():BusinessReport=>{const financial=['Super Admin','Store Manager'].includes(currentRole);return {title:mode==='shipments'?'Import shipment register':'Warehouse receiving status',filename:'ars-'+mode,period:'Matching shipments | ETA '+(etaFrom||'Any')+' to '+(etaTo||'Any'),headers:['Shipment','Purchase order','Supplier','Container','Origin','ETA','Status',...(financial?['Invoice currency','Exchange rate (LKR)','Freight (LKR)','Customs (LKR)','Clearance (LKR)']:[])],moneyColumns:financial?[8,9,10,11]:[],rows:visibleRows.map(r=>[r.shipment_reference,r.po_number,r.supplier_name,r.container_number,r.origin_country,reportDay(r.eta_date||''),r.status,...(financial?[r.invoice_currency,Number(r.exchange_rate_lkr),Number(r.freight_lkr),Number(r.customs_lkr),Number(r.clearance_lkr)]:[])]),summary:[{label:'Matching shipments',value:visibleRows.length},{label:'Partially received',value:visibleRows.filter(r=>r.status==='Partially Received').length}]};};
 const displayedRows=hasActiveFilters||showAll?visibleRows:visibleRows.slice(0,12);
 const pendingRecoveryOrders=mode==='receiving'?purchaseOrders.filter(po=>{
   if(po.shopId!==shopId)return false;
   try{return localStorage.getItem('ars:pending-receipt:'+JSON.stringify([shopId,po.id]))!==null;}
   catch{return false;}
 }):[];

 return <div className="space-y-3">
   {proposal&&focus&&<section className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
     <strong>Estimate for {focus.poNumber} · {focus.supplierName}</strong>
     <p>{proposal.notes} · {proposal.currency} at Rs. {proposal.exchangeRateLkr}. Review charges before registering. No stock or payment has been posted.</p>
     {loaded&&!openOrders.some(o=>o.id===orderFocus)&&<p role="alert">This order already has a shipment or is no longer open. No costs were added.</p>}
   </section>}
   <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
     <span className="flex-1 px-2 text-xs font-semibold text-slate-600">{mode==='shipments'?'Import shipment register':'Warehouse receiving queue'}</span>
     {taxConfig&&<ReportExportMenu report={shipmentReport} settings={taxConfig}/>}
     {mode==='shipments'&&['Super Admin','Store Manager'].includes(currentRole)&&<button type="button" disabled={!loaded||!!orderFocus&&!openOrders.some(po=>po.id===orderFocus)}
       onClick={()=>{setError('');setForm(old=>({...old,...proposal,purchaseOrderId:orderFocus}));setShipmentStep(0);setRegisterOpen(true);}} className="rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white">{proposal?'Review estimate & register':'+ Register shipment'}</button>}
   </div>
   {orderFocus&&<section className="ars-work-links rounded-xl border bg-white p-3">
     <div className="min-w-0 flex-1 basis-48"><strong>{focus?.poNumber||linked?.po_number||'Purchase order'} · {focus?.supplierName||linked?.supplier_name}</strong>
       <p className="mt-1 text-sm text-slate-600">{!loaded?'Checking the shipment register…':linked?
         'Shipment '+linked.shipment_reference+' · '+linked.status+(linked.status==='Received'?' · Review the recorded receipt before any correction.':mode==='shipments'?' · Check delivered quantities in Warehouse Receiving.':' · Record only the units received.'):
         mode==='shipments'&&openOrders.some(po=>po.id===orderFocus)?'No shipment yet. Register this order when shipping details are available.':'No registered shipment for this order.'}</p>
     </div>
     {mode==='receiving'&&<TaskLink task="shipment" orderId={orderFocus} label="Shipment details"/>}
     <TaskLink task="purchase" orderId={orderFocus} label="Purchase order"/>
     <button type="button" className="ars-outline" onClick={()=>setOrderFocus('')}>All orders ×</button>
   </section>}
   {pendingRecoveryOrders.length>0&&<section aria-label="Unconfirmed warehouse receipts" className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2"><h3 className="text-sm font-bold text-amber-900">Unconfirmed warehouse receipts</h3><p className="text-xs text-amber-900">Recover the original saved request even if the shipment is fully received. Do not create another delivery.</p>{pendingRecoveryOrders.map(po=><div key={po.id} className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>{po.poNumber} · {po.supplierName} · {po.status}</span><button type="button" disabled={!!receivingPo} onClick={()=>setReceivingPo({id:po.id,number:po.poNumber})} className="rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white disabled:opacity-50">Recover saved receipt</button></div>)}</section>}
   {error&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
   {notice&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
   {mode==='shipments'&&registerOpen&&['Super Admin','Store Manager'].includes(currentRole)&&createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3">
      <EditorDialogFrame title="Register incoming shipment" subtitle="Link the purchase order, record shipping costs and review before saving." section="Import shipments" closeLabel="Close shipment registration" busy={saving} onClose={closeRegistration}>
      <WizardProgress steps={["Shipment details","Import charges","Review & register"]} step={shipmentStep}/>
      <form id="shipment-register-form" onSubmit={add} onInvalidCapture={event=>{const field=event.target;if(!(field instanceof HTMLElement))return;const section=field.closest("[data-shipment-step]");const n=Number(section?.getAttribute("data-shipment-step"));if(n===0||n===1||n===2)setShipmentStep(n);}} className="min-h-0 flex-1 overflow-y-auto p-4">
      {error&&<p role="alert" className="mb-2 rounded bg-rose-50 p-2 text-sm text-rose-700">{error}</p>}
      <section data-shipment-step="0" hidden={shipmentStep!==0}>
      <h3 className="mb-2 text-sm font-semibold text-slate-900">1. Purchase order and shipment details</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-semibold">Purchase order *
          <select required value={form.purchaseOrderId} disabled={!!proposal} onChange={e=>setForm(v=>({...v,purchaseOrderId:e.target.value}))}
            className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="">Select open purchase order</option>
            {openOrders.map(po=><option key={po.id} value={po.id}>{po.poNumber} · {po.supplierName}</option>)}</select>
        </label>
        {([['shipmentReference','Shipment reference *'],['containerNumber','Container / BL reference'],['etaDate','Expected arrival date']] as const).map(([field,label])=>
          <label key={field} className="text-xs font-semibold">{label}
            <input required={field==='shipmentReference'} type={field==='etaDate'?'date':'text'}
              value={form[field]} onChange={e=>setForm(v=>({...v,[field]:e.target.value}))}
              className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" />
          </label>)}
      </div>
      </section>
      <section data-shipment-step="1" hidden={shipmentStep!==1}>
      <h3 className="mb-2 mt-4 border-t pt-3 text-sm font-semibold text-slate-900">2. Currency and import charges</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-semibold">Invoice currency<select value={form.currency} onChange={e=>setForm(v=>({...v,currency:e.target.value,exchangeRateLkr:e.target.value==='LKR'?'1':''}))}
          className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
          <option value="CNY">CNY</option><option value="USD">USD</option><option value="LKR">LKR</option></select></label>
        {([['exchangeRateLkr','LKR per foreign unit *'],['freightLkr','Freight LKR'],['customsLkr','Customs / duty LKR'],['clearanceLkr','Clearance LKR']] as const).map(([field,label])=><label key={field} className="text-xs font-semibold">{label}<input required={field==='exchangeRateLkr'} type="number" min={field==='exchangeRateLkr'?'0.000001':'0'} step={field==='exchangeRateLkr'?'any':'0.01'} value={form[field]} onChange={e=>setForm(v=>({...v,[field]:e.target.value}))} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"/></label>)}
      </div>
      <p className="mt-2 text-xs text-slate-600">Exchange rate is the documented LKR rate per foreign currency unit. Purchase order values are already in LKR; do not convert them again.</p>
      </section>
      <section data-shipment-step="2" hidden={shipmentStep!==2}>
      <h3 className="mb-2 mt-4 border-t pt-3 text-sm font-semibold text-slate-900">3. Review shipment and estimated landed cost</h3>
      <dl className="grid gap-2 rounded-lg border bg-white p-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-slate-500">Purchase order</dt><dd className="font-semibold">{selectedOrder?.poNumber||"Unavailable"}</dd></div><div><dt className="text-xs text-slate-500">Supplier</dt><dd className="font-semibold">{selectedOrder?.supplierName||"Unavailable"}</dd></div><div><dt className="text-xs text-slate-500">Shipment reference</dt><dd>{form.shipmentReference}</dd></div><div><dt className="text-xs text-slate-500">Container / BL</dt><dd>{form.containerNumber||"Not provided"}</dd></div><div><dt className="text-xs text-slate-500">Expected arrival</dt><dd>{form.etaDate||"Not provided"}</dd></div><div><dt className="text-xs text-slate-500">Recorded exchange rate</dt><dd>{form.currency} · {form.exchangeRateLkr} LKR per unit</dd></div>{([["Freight",form.freightLkr],["Customs / duty",form.customsLkr],["Clearance",form.clearanceLkr]] as const).map(([label,value])=><div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd>Rs. {format(value)}</dd></div>)}</dl>
      {validCharges&&selectedOrder&&<div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"><div><p className="text-xs text-slate-500">Purchase order value (LKR)</p><strong>Rs. {format(selectedOrder.total)}</strong></div><div><p className="text-xs text-slate-500">Import charges (LKR)</p><strong>Rs. {format(totalCharges)}</strong></div><div><p className="text-xs text-slate-500">Estimated landed total (LKR)</p><strong>Rs. {format(Number(selectedOrder.total)+totalCharges)}</strong></div></div>}

      {form.purchaseOrderId && <div className="mt-3 rounded-xl border border-slate-200 p-3">
        <h4 className="mb-2 text-xs font-bold text-slate-700">Linked purchase order · packaging quantities</h4>
        <div className="max-h-40 overflow-auto"><table className="w-full text-left text-xs">
          <thead className="bg-slate-50"><tr><th className="p-2">Product</th><th className="p-2">U/M</th><th className="p-2">Ordered</th><th className="p-2">Base quantity</th></tr></thead>
          <tbody>{purchaseOrders.find(po=>po.id===form.purchaseOrderId && po.shopId===shopId)?.items.map((item,index)=><tr key={index} className="border-t border-slate-100"><td className="p-2">{item.productName}</td><td className="p-2">{item.sellingUnitLabel || '—'}</td><td className="p-2">{item.quantity}</td><td className="p-2">{item.baseUnitsPerPurchaseUnit ? item.quantity*item.baseUnitsPerPurchaseUnit : '—'}</td></tr>)}</tbody>
        </table></div>
        <p className="mt-2 text-xs text-slate-500">Quantities are ordered quantities, not received stock. Conversion uses the saved purchase-order factor.</p>
      </div>}
      <label className="mt-3 block text-xs font-semibold">Notes / shipping documents
        <textarea value={form.notes} onChange={e=>setForm(v=>({...v,notes:e.target.value}))} rows={2} maxLength={2000} className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm" />
      </label>
      <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><ShieldCheck className="h-4 w-4 text-emerald-600"/>Registering a shipment does not add stock or pay suppliers.</p>
      </section>
      {shipmentStepIssue&&<p role="status" className="mt-3 text-xs text-amber-800">{shipmentStepIssue}</p>}
      </form>
      <footer className="shrink-0 flex justify-end gap-2 border-t p-3"><button type="button" disabled={saving} onClick={closeRegistration} className="rounded-lg border px-4 py-2 text-xs font-semibold">Cancel</button><WizardNavigation step={shipmentStep} lastStep={2} busy={saving} nextDisabled={loading||!!shipmentStepIssue} onBack={()=>setShipmentStep(n=>Math.max(0,n-1))} onNext={advanceShipment}/>{shipmentStep===2&&<button type="submit" form="shipment-register-form" disabled={saving||loading||!!registrationIssue} className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-bold disabled:opacity-50">{saving?'Saving…':'Register shipment'}</button>}</footer>
      </EditorDialogFrame>
    </div>,document.body)}
   <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
     <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">{mode==='shipments'?'Shipment history':'Shipments awaiting warehouse receipt'}</h3>
       <div className="flex flex-wrap items-center gap-2">
         <input aria-label="Search shipments or purchase orders" type="search" value={search} onChange={e=>{setSearch(e.target.value);setShowAll(false);}}
           placeholder="Find PO, supplier, shipment..." className="w-52 max-w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"/>
         <select aria-label="Shipment status" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}
           className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
           <option value="">{mode==='receiving'?'Awaiting receipt':'All shipment statuses'}</option>
           <option value="All">All statuses, including received</option>
           <option value="In Transit">In transit</option>
           <option value="Partially Received">Partially received</option>
           <option value="Received">Fully received</option>
         </select>
         <label className="text-xs font-semibold text-slate-600">ETA from
           <input type="date" aria-label="Shipment ETA from" value={etaFrom} onChange={e=>setEtaFrom(e.target.value)}
             className="ml-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" />
         </label>
         <label className="text-xs font-semibold text-slate-600">To
           <input type="date" aria-label="Shipment ETA to" value={etaTo} onChange={e=>setEtaTo(e.target.value)}
             className="ml-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" />
         </label>
         <button type="button" onClick={()=>{setOrderFocus('');setSearch('');setStatusFilter('');setEtaFrom('');setEtaTo('');setShowAll(false);}}
           className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold">Clear filters</button>
         <button type="button" disabled={loading} onClick={()=>void refresh()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold"><RefreshCcw className="h-4 w-4"/>Refresh</button>
       </div></div>
     <p className="mb-3 text-xs font-semibold text-slate-600">{visibleRows.length} matching shipments{hasActiveFilters?' · all results displayed':''}</p>
     <div className="max-h-[60dvh] space-y-2 overflow-y-auto overscroll-contain">
       {displayedRows.map(row=><article key={row.id} className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 lg:flex-row lg:items-center">
         <div className="min-w-0"><p className="font-bold text-slate-900">{row.shipment_reference} · {row.po_number}</p>
           <p className="mt-1 text-xs text-slate-600">{row.supplier_name} · {row.origin_country} · {row.invoice_currency} · {row.container_number||'Container not entered'}</p>
           <p className="mt-1 text-xs text-slate-500">ETA: {row.eta_date?reportDay(row.eta_date):'Not set'} · Freight Rs.{format(row.freight_lkr)} · Customs Rs.{format(row.customs_lkr)} · Clearance Rs.{format(row.clearance_lkr)}</p></div>
         <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-3 py-1 text-xs font-bold ${row.status==='Received'?'bg-emerald-100 text-emerald-700':'bg-amber-100 text-amber-800'}`}>{row.status}</span>
           {mode==='shipments'&&['Super Admin','Store Manager'].includes(currentRole)&&<button type="button" onClick={()=>setCostReview({id:row.id,reference:row.shipment_reference,shopId})} className="rounded-lg border bg-white px-3 py-2 text-xs font-bold">Review landed cost</button>}
           {mode==='shipments'&&['In Transit','Partially Received'].includes(row.status)&&<TaskLink task="receipt" orderId={row.purchase_order_id} label="Check delivery"/>}
           {mode==='receiving'&&['In Transit','Partially Received'].includes(row.status)&&<button type="button" disabled={saving} onClick={()=>{if(!receivingPo)setReceivingPo({id:row.purchase_order_id,number:row.po_number});}} className="rounded-xl bg-[#172a47] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50">Receive quantities</button>}
         </div>
       </article>)}
       {visibleRows.length===0&&!orderFocus&&<p className="rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500">No shipments to show. Create a supplier purchase order first, then register its shipment.</p>}
       {!hasActiveFilters&&visibleRows.length>12&&<button type="button" onClick={()=>setShowAll(value=>!value)}
          className="w-full rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700">
          {showAll?'Show fewer shipments':`Show ${visibleRows.length-12} more matching shipments`}
        </button>}
     </div>
     {mode==='receiving'&&<p className="mt-4 text-xs text-amber-800">Only record verified goods actually received. Damaged or missing items must remain outstanding; formal discrepancy resolution is still pending.</p>}
   </section>
   {mode==='shipments'&&costReview?.shopId===shopId&&['Super Admin','Store Manager'].includes(currentRole)&&<LandedCostApprovalPanel key={shopId+':'+costReview.id} shipmentId={costReview.id} reference={costReview.reference} authToken={authToken} shopId={shopId} canApprove={currentRole==='Super Admin'} settings={taxConfig} onClose={()=>setCostReview(null)} onChanged={()=>void refresh()} />}
   {mode==='receiving'&&receivingPo&&<PartialReceiptPanel key={shopId+':'+receivingPo.id} poId={receivingPo.id} poNumber={receivingPo.number} authToken={authToken} shopId={shopId} onClose={()=>setReceivingPo(null)} onCommitted={()=>{void refresh();onRefreshDb();}} />}
 </div>;
}
