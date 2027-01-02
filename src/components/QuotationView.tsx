import {useListState,useTask} from './WorkflowLinks';
import {billingModes,isBillingMode,type BillingMode} from '../utils/billingMode';
import {quoteRate,reviewRates,quoteLine,quotationIssue} from '../utils/quotationRates';
import {rupees} from '../utils/shopFinder';
import {InvoiceCopyLink} from './ShopFinder';
import {useResumeForm} from './WorkspaceResume';
import {useWorkCopy} from './WorkRecovery';
import {printQuotation} from '../utils/quotationDocument';
import { arsDisplayName } from '../utils/arsPrintLogo';
import { reportDay } from '../utils/reporting';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';
import { invoiceTotals, appliedInvoiceDiscount, invoiceLinePricing, sumMoney } from '../utils/invoiceTotals';
import { notify } from '../utils/notifications';

import {ConfirmationDialog,useConfirmationDialog} from './ConfirmationDialog';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  FileText,
  Plus,
  Trash2,
  Printer,
  ArrowRight,
  Search,
  X,
  Check,
  Clock,
} from 'lucide-react';
import { Product, Customer, Employee, Quotation, QuotationItem, StoreSettings } from '../types';

import type { EstimateDraft } from './CalculatorsView';

interface QuotationViewProps {
  initialDraft?: EstimateDraft | null;
  onDraftOpened?: () => void;
  products: Product[];
  customers: Customer[];
  employees: Employee[];
  quotations: Quotation[];
  taxConfig: StoreSettings;
  cashierName: string;
  canSelectPriceTier: boolean;
  authToken: string;
  onRefreshDb: () => void;
}

const STATUS_COLORS: Record<string, string> = {
  Draft: 'bg-slate-100 text-slate-600',
  Sent: 'bg-blue-100 text-blue-700',
  Accepted: 'bg-emerald-100 text-emerald-700',
  Expired: 'bg-amber-100 text-amber-700',
  Converted: 'bg-indigo-100 text-indigo-700',
};

export default function QuotationView({
  initialDraft,
  onDraftOpened,
  products,
  customers,
  employees,
  quotations,
  taxConfig,
  cashierName,
  canSelectPriceTier,
  authToken,
  onRefreshDb,
}: QuotationViewProps) {
  const currencySymbol = 'Rs.';
  const confirmation=useConfirmationDialog();
  const activeShopProfile = (taxConfig.shopProfiles || []).find((s) => s.id === taxConfig.activeShopId);
  const shopName = arsDisplayName(activeShopProfile?.name || taxConfig.storeName);
  const shopAddress = activeShopProfile?.address || '';
  const shopPhone = activeShopProfile?.phone || '';

  const authFetch = (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${authToken}`);
    if(taxConfig.activeShopId)headers.set('X-Shop-Id',taxConfig.activeShopId);
    if (!headers.has('Content-Type') && init?.body) headers.set('Content-Type', 'application/json');
    return fetch(url, { ...init, headers }).then(async response => {
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'Quotation action was not completed.');
      }
      return response;
    });
  };

  const [isComposing, setIsComposing] = useState(!!initialDraft);
  React.useEffect(() => {
    if (initialDraft) onDraftOpened?.();
  }, [initialDraft, onDraftOpened]);
  const [searchTerm, setSearchTerm] = useListState<string>('QuotationView/searchTerm','');
  const taskRequest=useTask();
  React.useEffect(()=>{if(taskRequest?.task==='quote'&&taskRequest.reference){setSearchTerm(taskRequest.reference);setStatusFilter('All');}},[taskRequest]);
  const [statusFilter, setStatusFilter] = useListState<string>('QuotationView/statusFilter','All');

  // Form state
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [quoteItems, setQuoteItems] = useState<QuotationItem[]>(initialDraft ? [initialDraft.item] : []);
  const [quoteDiscount, setQuoteDiscount] = useState(0);
  const [quoteNotes, setQuoteNotes] = useState(initialDraft?.notes ?? '');
  const [validUntil, setValidUntil] = useState('');
  const [prodSearch, setProdSearch] = useState('');
  const [unitProduct,setUnitProduct]=useState<Product|null>(null);
  const [unitQuantities,setUnitQuantities]=useState<Record<string,string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const quotationSaveLock=React.useRef(false);
  const quotationCloseLock=React.useRef(false);
  const [quoteCloseBusy,setQuoteCloseBusy]=useState(false);
  const [quoteMode,setQuoteMode]=useState<BillingMode>(canSelectPriceTier&&initialDraft?.item.priceTier||'retail');
  const [checking,setChecking]=useState('');
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [selectedSalesRepId, setSelectedSalesRepId] = useState('');
  const [paymentMethod,setPaymentMethod]=useState<'Cash'|'Bank Transfer'|'Credit Account'>('Cash');
  const [accounts,setAccounts]=useState<{id:string;name:string;kind:string;active:boolean}[]>([]);
  const [accountId,setAccountId]=useState('');
  const [dueDate,setDueDate]=useState('');
  const [creditEvidence,setCreditEvidence]=useState('');
  const [accountError,setAccountError]=useState('');
  const [accountsLoading,setAccountsLoading]=useState(false);
  const pendingUnits=unitProduct&&Object.values(unitQuantities).some(v=>Number(v)>0)
    ?{productId:unitProduct.id,quantities:unitQuantities,units:unitProduct.sharedStockUnits?.units}:undefined;
  const hasQuoteWork=!!(quoteItems.length||quoteNotes||quoteDiscount||validUntil||pendingUnits);
  const finishQuotationDraft=useWorkCopy('Quotation',isComposing,{quoteItems,quoteDiscount,quoteNotes,validUntil,customerId:selectedCustomer?.id,quoteMode,pendingUnits},undefined,false,hasQuoteWork);

  React.useEffect(()=>{
    setAccounts([]);setAccountId('');setSelectedSalesRepId('');setDueDate('');setCreditEvidence('');setAccountError('');
    if(!canSelectPriceTier||!taxConfig.activeShopId){setAccountsLoading(false);return;}
    const controller=new AbortController();
    setAccountsLoading(true);
    authFetch('/api/financial-accounts',{signal:controller.signal,cache:'no-store'}).then(r=>r.json()).then(rows=>{if(!Array.isArray(rows))throw Error('Invalid account list.');if(!controller.signal.aborted)setAccounts(rows);}).catch(error=>{if(!controller.signal.aborted)setAccountError(error.message);}).finally(()=>{if(!controller.signal.aborted)setAccountsLoading(false);});
    return()=>controller.abort();
  },[authToken,taxConfig.activeShopId,canSelectPriceTier]);
  useResumeForm(isComposing&&hasQuoteWork?{quoteItems,quoteDiscount,quoteNotes,validUntil,customerId:selectedCustomer?.id,quoteMode,pendingUnits}:null,saved=>{
    if(initialDraft)return;
    const customer=customers.find(c=>c.id===saved.customerId&&c.shopId===taxConfig.activeShopId);
    if((saved.customerId&&!customer)||!saved.quoteItems.every(line=>products.some(p=>p.id===line.productId&&p.shopId===taxConfig.activeShopId&&
      (!line.sellingUnitId||p.sharedStockUnits?.units.some(u=>u.id===line.sellingUnitId&&u.baseUnits===line.baseUnitsPerSaleUnit))))){
      notify.warning('Quotation references changed. Check unfinished entries before continuing.');return;
    }
    if(saved.pendingUnits){
      const pending=saved.pendingUnits;
      const source=products.find(p=>p.id===pending.productId&&p.shopId===taxConfig.activeShopId);
      if(!source?.sharedStockUnits||!pending.units?.every(old=>source.sharedStockUnits?.units.some(u=>
        u.id===old.id&&u.baseUnits===old.baseUnits&&u.label===old.label))){
        notify.warning('Packaging changed. Review the unfinished quotation before continuing.');return;
      }
      setUnitProduct(source);setUnitQuantities(pending.quantities);
    }
    setQuoteMode(canSelectPriceTier&&isBillingMode(saved.quoteMode)?saved.quoteMode:'retail');
    setSelectedCustomer(customer||null);setQuoteItems(saved.quoteItems);setQuoteDiscount(saved.quoteDiscount);
    setQuoteNotes(saved.quoteNotes);setValidUntil(saved.validUntil);setIsComposing(true);
  },isSaving);
  const quotationDirty=hasQuoteWork;
  const resetQuotationComposer=()=>{
    setQuoteMode('retail');setIsComposing(false);setQuoteItems([]);setUnitProduct(null);setUnitQuantities({});setSelectedCustomer(null);
    setQuoteNotes('');setQuoteDiscount(0);setValidUntil('');setProdSearch('');
  };
  const requestQuotationClose=async()=>{
    if(quotationSaveLock.current||isSaving||quotationCloseLock.current)return;
    quotationCloseLock.current=true;setQuoteCloseBusy(true);
    try{
      if(quotationDirty&&!await confirmation.ask({title:'Discard unrecorded quotation?',message:'This quotation has not been saved. Keep editing to save it explicitly, or discard these unrecorded details.',confirmLabel:'Discard draft',destructive:true}))return;
      if(!quotationSaveLock.current)resetQuotationComposer();
    }finally{quotationCloseLock.current=false;setQuoteCloseBusy(false);}
  };
  // A conversion may post an invoice. Never treat it as an editable draft.
  useWorkspaceBlocker(()=>isComposing||quotationSaveLock.current||quotationCloseLock.current||isSaving||!!convertingId);
  React.useEffect(()=>{
    if(!isComposing||isSaving||quoteCloseBusy||confirmation.request)return;
    const handler=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();void requestQuotationClose();
    };
    document.addEventListener('keydown',handler);return ()=>document.removeEventListener('keydown',handler);
  });
  const receivingAccounts=accounts.filter(a=>a.active&&a.kind===(paymentMethod==='Cash'?'Office Cash':'Bank'));
  const selectedAccount=receivingAccounts.find(a=>a.id===accountId);
  const activeSalesReps=employees.filter(rep=>rep.shopId===taxConfig.activeShopId && rep.name.trim());

  const taxRate = activeShopProfile?.taxRate ?? taxConfig.taxRate;

  const filteredProducts = useMemo(() => {
    const q=prodSearch.trim().toLowerCase();
    return q?products.filter(p=>p.shopId===taxConfig.activeShopId&&p.status!=='Inactive'&&
      [p.name,p.sku,p.barcode].some(v=>v?.toLowerCase().includes(q))).slice(0,8):[];
  },[products,prodSearch,taxConfig.activeShopId]);

  const priceLabel=(product:Product,unitId?:string)=>{
    try{return rupees(quoteRate(product,quoteMode,canSelectPriceTier,unitId).sellingPrice);}
    catch{return 'Missing '+quoteMode+' price';}
  };
  // Validate every unit before merging any of them into the editable quotation.
  function appendLines(product:Product,quantities:{id?:string;quantity:number}[]){
    try{
      if(!quantities.some(row=>row.quantity>0)||quantities.some(row=>!Number.isSafeInteger(row.quantity)||row.quantity<0||row.quantity>1e9))
        throw Error('Enter whole quantities for at least one selling unit.');
      const next=quoteItems.slice();
      for(const {id,quantity} of quantities){
        if(!quantity)continue;
        const unit=product.sharedStockUnits?.units.find(u=>u.id===id);
        const rate=quoteRate(product,quoteMode,canSelectPriceTier,id);
        const idx=next.findIndex(i=>i.productId===product.id&&i.sellingUnitId===id&&i.priceTier===rate.priceTier&&i.sellingPrice===rate.sellingPrice&&
          i.baseUnitsPerSaleUnit===unit?.baseUnits&&i.sellingUnitLabel===unit?.label&&!i.discount&&!i.discountAmount);
        if(idx>=0){
          if(next[idx].quantity+quantity>1e9)throw Error('Quantity exceeds allowed range.');
          next[idx]={...next[idx],quantity:next[idx].quantity+quantity};
        }else next.push({productId:product.id,productName:product.name,quantity,discount:0,...rate,
          sellingUnitId:id,sellingUnitLabel:unit?.label,baseUnitsPerSaleUnit:unit?.baseUnits});
      }
      if(next.length>100)throw Error('A quotation supports at most 100 lines.');
      setQuoteItems(next);setUnitProduct(null);setUnitQuantities({});setProdSearch('');
    }catch(error){notify.warning((error as Error).message);}
  }
  const addItem=(product:Product)=>{
    if(product.sharedStockUnits){setUnitProduct(product);setUnitQuantities({});setProdSearch('');return;}
    appendLines(product,[{quantity:1}]);
  };
  const addSelectedQuoteUnits=()=>{
    if(unitProduct?.sharedStockUnits)appendLines(unitProduct,unitProduct.sharedStockUnits.units.map(u=>({id:u.id,quantity:Number(unitQuantities[u.id]||0)})));
  };
  const updateItem = (idx: number, patch: Partial<QuotationItem>) => {
    setQuoteItems((prev) => prev.map((item, i) => i === idx ? { ...item, ...patch } : item));
  };

  const removeItem = (idx: number) => setQuoteItems((prev) => prev.filter((_, i) => i !== idx));

  const ratedItems=useMemo(()=>quoteItems.map(line=>quoteLine(line,products.find(p=>
    p.shopId===taxConfig.activeShopId&&p.id===line.productId))),[quoteItems,products,taxConfig.activeShopId]);
  const { subtotal, tax, total } = useMemo(() => {
    const sub = sumMoney(ratedItems.map(item=>invoiceLinePricing(item.sellingPrice,item.quantity,item.discount,item.discountAmount).lineTotal));
    return invoiceTotals(sub, taxRate, quoteDiscount);
  }, [ratedItems, quoteDiscount, taxRate]);
  const staleIndex=reviewRates(quoteItems,products,taxConfig.activeShopId||'').findIndex(Boolean);
  const quoteIssue=staleIndex>=0?'Line '+(staleIndex+1)+' changed. Remove it and add the product again.':
    quotationIssue(ratedItems,subtotal,quoteDiscount,total,
      id=>products.find(p=>p.shopId===taxConfig.activeShopId&&p.id===id)?.saleRules);
  const effectiveQuoteDiscount=appliedInvoiceDiscount(subtotal,quoteDiscount);

  const handleSave = async () => {
    if(!isComposing||quotationSaveLock.current||quotationCloseLock.current||isSaving)return;
    if (!selectedCustomer?.id) return notify.warning('Choose a registered customer first.');
    if (unitProduct) return notify.warning('Add or cancel the pending selling-unit selection before saving.');
    if (quoteItems.length === 0) return notify.warning('Add at least one product to the quote.');
    if(quoteIssue)return notify.warning(quoteIssue);
    quotationSaveLock.current=true;setIsSaving(true);
    try {
      await authFetch('/api/quotations', {
        method: 'POST',
        body: JSON.stringify({
          customerName: selectedCustomer?.name || 'Walk-in Customer',
          customerId: selectedCustomer?.id,
          customerPhone: selectedCustomer?.phone,
          items: ratedItems,
          subtotal, tax,
          discountAmount: effectiveQuoteDiscount,
          total, validUntil: validUntil || undefined,
          notes: quoteNotes,
        }),
      });
      finishQuotationDraft();resetQuotationComposer();
      onRefreshDb();
    } catch (error) {
      notify.warning(error instanceof Error ? error.message : 'Quotation was not saved.');
    } finally {
      quotationSaveLock.current=false;setIsSaving(false);
    }
  };

  const handleUpdateStatus = async (id: string, status: string) => {
    try {
      await authFetch(`/api/quotations/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
      onRefreshDb();
    } catch(error) {
      notify.warning(error instanceof Error ? error.message : 'Quotation status could not be updated.');
      onRefreshDb();
    }
  };

  const handleConvert = async (q: Quotation) => {
    if (!activeSalesReps.some(rep=>rep.id===selectedSalesRepId)) {
      notify.warning('Select the Sales Representative responsible for this invoice.');
      return;
    }
    if(convertingId)return;
    const changes=reviewRates(q.items,products,taxConfig.activeShopId||'');
    if(changes.some((reason,i)=>reason&&(q.items[i].sellingUnitId||q.items[i].priceTier))){
      setChecking(q.id);notify.warning('A saved unit or trade rate changed. Review the quotation and issue a new one before converting.');return;
    }
    if(!canSelectPriceTier){notify.warning('A manager must authorize quotation conversion and payment.');return;}
    const credit=paymentMethod==='Credit Account';
    if(credit&&(!dueDate||dueDate<reportDay(new Date())||!creditEvidence.trim())){notify.warning('Enter agreed credit due date and evidence.');return;}
    if(!credit&&(!selectedAccount||accountsLoading||q.total<=0)){notify.warning('Select an active receiving account for a positive paid invoice.');return;}
    const payload={paymentMethod,salesRepId:selectedSalesRepId,...(credit?{creditTerms:{dueDate,evidence:creditEvidence.trim()}}:{destinationAccountId:accountId,paymentConfirmed:true})};
    if (!await confirmation.ask({title:credit?'Convert quotation to credit invoice':'Convert quotation to paid invoice',message:credit?'Confirm the agreed credit terms. This posts a sale, reduces stock and increases the customer outstanding balance.':'Confirm full payment has been received. This posts a sale, reduces stock and records the funds in the selected account.',confirmLabel:credit?'Confirm credit sale':'Confirm paid sale',facts:[{label:'Quotation',value:q.quoteNumber},{label:'Pricing',value:changes.some(Boolean)?'Keep agreed prices. Catalog rates differ.':'Use saved quotation prices'},{label:'Customer',value:q.customerName},{label:credit?'Amount due':'Amount received',value:'Rs. '+q.total.toFixed(2)},{label:'Payment method',value:paymentMethod},credit?{label:'Due date',value:dueDate}:{label:'Receiving account',value:selectedAccount!.name}]})) return;
    setConvertingId(q.id);
    try {
      await authFetch(`/api/quotations/${q.id}/convert`, { method: 'POST', body: JSON.stringify(payload) });
      setChecking('');setAccountId('');setCreditEvidence('');setDueDate('');setPaymentMethod('Cash');
      notify.success('Quotation converted to invoice.');
      onRefreshDb();
    } catch(error) {
      notify.warning(error instanceof Error ? error.message : 'Quotation could not be converted. Check invoice history before retrying.');
      onRefreshDb();
    } finally {
      setConvertingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!await confirmation.ask({title:'Delete quotation',message:'Only an unconverted draft or expired quotation may be removed. No sale is reversed.',confirmLabel:'Delete quotation',destructive:true})) return;
    try {
      await authFetch(`/api/quotations/${id}`, { method: 'DELETE' });
      onRefreshDb();
    } catch(error) { notify.warning(error instanceof Error ? error.message : 'Could not delete quotation.'); }
  };

  const printQuote = (q:Quotation) => {
    try{printQuotation(q,taxConfig);}catch(error){notify.warning(error instanceof Error?error.message:'Unable to print quotation.');}
  };

  const displayed = quotations.filter((q) => {
    const matchSearch = !searchTerm || q.quoteNumber.toLowerCase().includes(searchTerm.toLowerCase()) || q.customerName.toLowerCase().includes(searchTerm.toLowerCase());
    const matchStatus = statusFilter === 'All' || q.status === statusFilter;
    return q.shopId===taxConfig.activeShopId&&matchSearch&&matchStatus;
  });

  const reviewed=displayed.find(q=>q.id===checking);
  const differences=reviewed?reviewRates(reviewed.items,products,taxConfig.activeShopId||''):[];
  return (
    <div className="space-y-3">
      {confirmation.request&&<ConfirmationDialog request={confirmation.request} onDecision={confirmation.settle}/>}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2">
        <span className="px-2 text-xs font-semibold text-slate-600">{displayed.length} matching quotations</span>
        <button type="button" onClick={()=>setIsComposing(true)} className="flex items-center gap-1.5 rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white"><Plus className="h-4 w-4"/>New Quote</button>
      </div>

      {reviewed&&<section className="ars-sheet p-3 text-sm" aria-label="Saved quotation rates">
        <div className="flex flex-wrap justify-between gap-2"><strong>{reviewed.quoteNumber} · {reviewed.customerName} · {rupees(reviewed.total)}</strong>
          <button className="underline" onClick={()=>setChecking('')}>Close details</button></div>
        <div className="max-h-56 overflow-auto">{reviewed.items.map((item,i)=><div key={i} className="flex flex-wrap justify-between gap-2 border-b py-2">
          <span>{item.productName} · {item.quantity} {item.sellingUnitLabel||'units'}</span>
          <span className="capitalize">{item.priceTier||'retail'} · {rupees(item.sellingPrice)} each</span>
          {differences[i]&&<strong className="text-amber-900">{differences[i]}</strong>}</div>)}</div>
        <p className="mt-2 text-xs">Conversion keeps the agreed rates. Changed packaging or trade rates require a new quotation.</p>
        {reviewed.convertedToTxId&&<InvoiceCopyLink id={reviewed.convertedToTxId}/>}
      </section>}
      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-48">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} aria-label="Search by quotation number or customer" placeholder="Search quote # or customer..." className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-200" />
        </div>
        {['All', 'Draft', 'Sent', 'Accepted', 'Expired', 'Converted'].map((s) => (
          <button key={s} onClick={() => setStatusFilter(s)} className={`text-xs px-3 py-1.5 rounded-lg font-medium transition ${statusFilter === s ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{s}</button>
        ))}
      </div>

      <ReportExportMenu settings={taxConfig} report={()=>({title:'Quotation register',filename:'ars-quotations',period:'Matching quotations | '+statusFilter,headers:['Quotation','Date','Valid until','Customer','Subtotal (LKR)','Tax (LKR)','Discount (LKR)','Total (LKR)','Status','Converted invoice ID'],moneyColumns:[4,5,6,7],rows:displayed.map(q=>[q.quoteNumber,reportDay(q.date),q.validUntil||'',q.customerName,q.subtotal,q.tax,q.discountAmount,q.total,q.status,q.convertedToTxId||'']),summary:[{label:'Matching quotes',value:displayed.length},{label:'Converted quotes',value:displayed.filter(q=>q.status==='Converted').length}]})}/>
      {/* Quotations list */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-xs max-h-[65dvh] overflow-auto">
        {displayed.length === 0 ? (
          <div className="text-center py-16 text-slate-400 text-sm">
            <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
            No quotations yet. Create one to get started.
          </div>
        ) : (
          <table className="w-full min-w-[760px] text-xs text-left"><caption className="caption-top px-4 pb-3 text-left text-xs font-semibold text-slate-700">
              Sales Representative for invoice conversion
              <select aria-label="Select Sales Representative for quotation invoice" value={selectedSalesRepId}
                onChange={event=>setSelectedSalesRepId(event.target.value)}
                className="ml-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="">Select representative</option>
                {activeSalesReps.map(rep=><option key={rep.id} value={rep.id}>{rep.name}</option>)}
              </select>
              {activeSalesReps.length===0&&<span className="ml-2 text-rose-700">Register Sales Representatives in Staff first.</span>}
              {canSelectPriceTier?<div className="mt-2 flex flex-wrap items-end gap-2">
                <label>Payment method<select disabled={!!convertingId} value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value as typeof paymentMethod);setAccountId('');}} className="ml-2 rounded border p-2"><option>Cash</option><option>Bank Transfer</option><option>Credit Account</option></select></label>
                {paymentMethod==='Credit Account'?<><label>Due date<input type="date" min={reportDay(new Date())} value={dueDate} disabled={!!convertingId} onChange={e=>setDueDate(e.target.value)} className="ml-2 rounded border p-2"/></label><label>Agreed terms / evidence<input value={creditEvidence} maxLength={500} disabled={!!convertingId} onChange={e=>setCreditEvidence(e.target.value)} placeholder="Agreed payment terms" className="ml-2 rounded border p-2"/></label></>:<label>Receiving account<select disabled={accountsLoading||!!convertingId} value={accountId} onChange={e=>setAccountId(e.target.value)} className="ml-2 rounded border p-2"><option value="">{accountsLoading?'Loading accounts…':'Select account'}</option>{receivingAccounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
                {accountError&&paymentMethod!=='Credit Account'&&<p role="alert" className="text-rose-700">{accountError}</p>}
              </div>:<p className="mt-2 text-slate-600">A manager must convert quotations into invoices.</p>}
            </caption>
            
            <thead className="sticky top-0 z-10 bg-slate-50 text-slate-400 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2">Quote #</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Customer</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2">Valid Until</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {displayed.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50/50">
                  <td className="px-3 py-2 font-mono font-semibold text-indigo-600"><button type="button" className="underline" aria-expanded={checking===q.id} onClick={()=>setChecking(checking===q.id?'':q.id)}>{q.quoteNumber}</button></td>
                  <td className="px-3 py-2 text-slate-500">{reportDay(q.date)}</td>
                  <td className="px-3 py-2 font-medium text-slate-800">{q.customerName}</td>
                  <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">Rs.{q.total.toFixed(2)}</td>
                  <td className="px-3 py-2 text-slate-500">{q.validUntil || '—'}</td>
                  <td className="px-3 py-2">
                    <select
                      value={q.status}
                      onChange={(e) => handleUpdateStatus(q.id, e.target.value)}
                      disabled={q.status === 'Converted'}
                      className={`text-[10px] font-semibold px-2 py-1 rounded-full border-0 outline-none cursor-pointer ${STATUS_COLORS[q.status] || 'bg-slate-100 text-slate-600'}`}
                    >
                      {[q.status, ...(({Draft:['Sent'],Sent:['Accepted','Expired'],Accepted:['Expired'],Expired:[],Converted:[]} as Record<string,string[]>)[q.status] || [])].map((status) => <option key={status} value={status}>{status}</option>)}
                      {q.status === 'Converted' && <option>Converted</option>}
                    </select>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => printQuote(q)} title="Print" className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition">
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {q.status === 'Accepted' && (
                        <button
                          onClick={() => handleConvert(q)}
                          disabled={!!convertingId||!canSelectPriceTier||!selectedSalesRepId||(paymentMethod==='Credit Account'?(!dueDate||!creditEvidence.trim()):!selectedAccount||accountsLoading)}
                          title="Convert to Sale"
                          className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded transition"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {['Draft', 'Expired'].includes(q.status) && (
                        <button onClick={() => handleDelete(q.id)} title="Delete" className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Compose Modal */}
      {isComposing && createPortal(
        <div className="fixed inset-0 bg-black/40 z-[120] flex items-center justify-center p-3 sm:p-5">
          <div role="dialog" aria-modal="true" aria-label="New quotation" className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl flex max-h-[min(92dvh,900px)] flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between px-3 py-2 sm:px-5 border-b border-slate-100">
              <h3 className="font-semibold text-slate-900">New Quotation</h3>
              <button type="button" aria-label="Close quotation" disabled={isSaving||quoteCloseBusy} onClick={()=>void requestQuotationClose()} className="p-1 rounded hover:bg-slate-100 disabled:opacity-50"><X className="w-4 h-4" /></button>
            </div>
            <fieldset disabled={isSaving||quoteCloseBusy} className="min-w-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-3">
              {/* Customer picker */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Customer</label>
                <select
                  value={selectedCustomer?.id || ''}
                  aria-label="Quotation customer" onChange={e=>{
                    const buyer=customers.find(c=>c.id===e.target.value&&c.shopId===taxConfig.activeShopId);
                    setSelectedCustomer(buyer||null);
                    setQuoteMode(canSelectPriceTier&&isBillingMode(buyer?.billingMode)?buyer!.billingMode!:'retail');
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-200"
                >
                  <option value="">Select registered customer shop</option>
                  {customers.filter((c) => c.id !== 'cust-walkin'&&c.shopId===taxConfig.activeShopId).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1"><div className="ars-work-links" role="group" aria-label="Prices for new quotation items">
                <strong className="text-xs">New items</strong>
                {billingModes.map(mode=><button key={mode} type="button" className="ars-outline capitalize" aria-pressed={mode===quoteMode}
                  disabled={!canSelectPriceTier&&mode!=='retail'} onClick={()=>setQuoteMode(mode)}>{mode}</button>)}
              </div><p className="text-xs text-slate-600">
                {selectedCustomer?.billingMode&&'Customer pricing · '+selectedCustomer.billingMode+'. '}
                {!canSelectPriceTier?'Only managers can quote trade prices. ':''}Existing lines keep their rates. Change each line separately.
              </p></div>
              {/* Valid Until */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Valid Until</label>
                  <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-200" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Invoice discount (Rs.)</label>
                  <input aria-label="Invoice discount in rupees" type="number" step="0.01" min="0" max={subtotal} value={quoteDiscount} onChange={(e) => setQuoteDiscount(Number(e.target.value))} className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-200" />
                </div>
              </div>
              {/* Product search + add */}
              <div className="relative">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Add Product</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                  <input value={prodSearch} onChange={(e) => setProdSearch(e.target.value)} disabled={!!unitProduct} placeholder={unitProduct?"Add or cancel selected units first":"Search product name or SKU..."} className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-200" />
                </div>
                {filteredProducts.length > 0 && (
                  <div className="absolute z-10 w-full bg-white border border-slate-200 rounded-lg shadow-lg mt-1 max-h-48 overflow-y-auto">
                    {filteredProducts.map((p) => (
                      <button key={p.id} onClick={() => addItem(p)} className="w-full text-left px-3 py-2 hover:bg-indigo-50 text-xs flex justify-between items-center">
                        <span className="font-medium text-slate-800">{p.name}</span>
                        <span className="text-slate-500 font-mono">{p.variants?.length?'Use Billing for variants':p.sharedStockUnits?'Choose units':priceLabel(p)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {unitProduct?.sharedStockUnits&&<section className="rounded-xl border p-3 space-y-2"><div className="flex justify-between"><strong>{unitProduct.name}</strong><button type="button" onClick={()=>setUnitProduct(null)}>Cancel</button></div><p className="text-xs text-slate-500">Enter quantities for one or more units. Quotations do not reserve stock. Availability is checked when invoicing.</p><div className="grid grid-cols-2 gap-2">{unitProduct.sharedStockUnits.units.map(unit=><label key={unit.id} className="text-xs">{unit.label} ({unit.baseUnits}) · {priceLabel(unitProduct,unit.id)}<input type="number" min="0" step="1" value={unitQuantities[unit.id]||''} onChange={e=>setUnitQuantities(old=>({...old,[unit.id]:e.target.value}))} placeholder="0" className="block w-full rounded border p-2"/></label>)}</div><button type="button" onClick={addSelectedQuoteUnits} className="w-full rounded bg-[#182a45] p-2 text-xs font-bold text-white">Add selected units</button></section>}
              {/* Items table */}
              {quoteItems.length > 0 && (
                <div className="border border-slate-100 rounded-lg overflow-x-auto">
                  <table className="ars-quote-lines w-full text-xs">
                    <thead className="bg-slate-50 text-slate-400 text-[10px] uppercase">
                      <tr><th className="px-3 py-2 text-left">Product</th><th className="px-3 py-2">Qty</th><th className="px-3 py-2">Price</th><th className="px-3 py-2">Disc%</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2"></th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {quoteItems.map((item, idx) => {
                        const effective=ratedItems[idx].discount;
                        const lineTotal = invoiceLinePricing(item.sellingPrice,item.quantity,effective,item.discountAmount).lineTotal;
                        const source=products.find(p=>p.id===item.productId&&p.shopId===taxConfig.activeShopId);
                        const changeRate=(mode:BillingMode,id?:string)=>{
                          if(!source)return;
                          try{
                            const rate=quoteRate(source,mode,canSelectPriceTier,id);
                            const unit=source.sharedStockUnits?.units.find(u=>u.id===id);
                            updateItem(idx,{...rate,sellingUnitId:id,sellingUnitLabel:unit?.label,baseUnitsPerSaleUnit:unit?.baseUnits});
                          }catch(error){notify.warning((error as Error).message);}
                        };
                        return (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-medium text-slate-800">{item.productName}{source?.sharedStockUnits&&<select aria-label="Quotation U/M" value={item.sellingUnitId||''} onChange={e=>changeRate(item.priceTier||'retail',e.target.value)} className="block rounded border p-1 text-xs">
                              {source.sharedStockUnits.units.map(u=><option key={u.id} value={u.id}>{u.label} ({u.baseUnits})</option>)}</select>}</td>
                            <td className="px-3 py-2"><input aria-label={item.productName+' quantity, line '+(idx+1)} type="number" min="1" value={item.quantity} onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })} className="w-20 border border-slate-200 rounded px-1 py-1 text-center focus:ring-2 focus:ring-indigo-400" /></td>
                            <td className="px-3 py-2 font-mono text-slate-700">Rs.{item.sellingPrice.toFixed(2)}{canSelectPriceTier&&source&&<select aria-label="Quotation price tier" value={item.priceTier||'retail'} onChange={e=>changeRate(e.target.value as BillingMode,item.sellingUnitId)} className="block rounded border p-1 text-xs capitalize">
                              {billingModes.map(mode=><option key={mode} value={mode}>{mode}</option>)}</select>}</td>
                            <td className="px-3 py-2"><input aria-label={item.productName+' discount percent, line '+(idx+1)} type="number" min="0" step="0.01" max="100" value={item.discount} onChange={(e) => updateItem(idx, { discount: Number(e.target.value) })} className="w-20 border border-slate-200 rounded px-1 py-1 text-center focus:ring-2 focus:ring-indigo-400" />{effective>item.discount&&<span className="block font-semibold text-emerald-800">Bulk {effective}% applied</span>}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">{quoteIssue?'—':'Rs.'+lineTotal.toFixed(2)}</td>
                            <td className="px-3 py-2"><button type="button" aria-label={'Remove '+item.productName+' line '+(idx+1)} onClick={() => removeItem(idx)} className="rounded p-2 text-rose-700 hover:bg-rose-50"><X className="w-3 h-3" /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!quoteIssue&&<div className="text-right px-3 py-3 bg-slate-50/50 space-y-1 text-xs">
                    <div className="text-slate-600">Subtotal: Rs.{subtotal.toFixed(2)}</div>
                    {effectiveQuoteDiscount > 0 && <div className="text-slate-500">Discount: -Rs.{effectiveQuoteDiscount.toFixed(2)}</div>}
                    <div className="text-slate-600">Tax ({activeShopProfile?.taxRate ?? taxConfig.taxRate}%): Rs.{tax.toFixed(2)}</div>
                    <div className="font-bold text-slate-900 text-sm">Total: Rs.{total.toFixed(2)}</div>
                  </div>}
                </div>
              )}
              {/* Less frequently needed details stay collapsed without discarding values. */}
              <details className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer text-xs font-semibold text-slate-700">Additional notes (optional)</summary>
                <label className="mt-2 block text-xs font-semibold text-slate-700 mb-1">Notes (optional)</label>
                <textarea rows={2} value={quoteNotes} onChange={(e) => setQuoteNotes(e.target.value)} placeholder="Terms, conditions, delivery notes..." className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-200 resize-none" />
              </details>
            </fieldset>
            <div className="flex flex-wrap shrink-0 items-center justify-between gap-2 px-3 py-2 sm:px-5 border-t border-slate-100 bg-white">
              {quoteIssue?<span role="alert" className="text-xs font-semibold text-rose-800">{quoteIssue}</span>:
                <span className="text-xs font-semibold text-slate-600">{quoteItems.length} product(s) · Rs.{total.toFixed(2)}</span>}
              <div className="flex items-center gap-2"><button type="button" disabled={isSaving||quoteCloseBusy} onClick={()=>void requestQuotationClose()} className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg transition disabled:opacity-50">Cancel</button>
              <button onClick={handleSave} disabled={isSaving || quoteCloseBusy || quoteItems.length === 0 || !!quoteIssue} className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg transition disabled:opacity-50">
                <Check className="w-3.5 h-3.5" /> {isSaving ? 'Saving...' : 'Save Quotation'}
              </button></div>
            </div>
          </div>
        </div>, document.body
      )}
    </div>
  );
}
