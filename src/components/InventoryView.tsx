import {useListState} from './WorkflowLinks';
import {useResumeForm} from './WorkspaceResume';
import {ReturnLabel} from './WorkspaceNavigation';
import {useWorkCopy} from './WorkRecovery';
import { SidePanelFrame } from './SidePanelFrame';
import { EditorDialogFrame } from './EditorDialogFrame';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import { reportDay, reportTime, inReportPeriod } from '../utils/reporting';
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { notify } from '../utils/notifications';
import {
  History,
  TrendingDown,
  TrendingUp,
  Sliders,
  Search,
  Filter,
  PlusCircle,
  FileCheck2,
  X,
} from 'lucide-react';
import { Product, StockLog, Role, StoreSettings } from '../types';

import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';

interface InventoryViewProps {
  recordStock?:(productId:string,kind:'Stock count'|'Damage')=>void;
  focusProduct?:{id:string};
  taxConfig: StoreSettings;
  products: Product[];
  stockLogs: StockLog[];
  currentRole: Role;
  currentUser: string;
  onEditProduct: (id: string, prodData: Partial<Product> & { reason?: string; user?: string; expectedStockQuantity?: number }) => Promise<void>;
}

export default function InventoryView({
  focusProduct,recordStock,
  taxConfig,
  products,
  stockLogs,
  currentRole,
  currentUser,
  onEditProduct,
}: InventoryViewProps) {
  // Filters
  const [searchTerm, setSearchTerm] = useListState<string>('InventoryView/searchTerm','');
  const [logTypeFilter, setLogTypeFilter] = useListState<string>('InventoryView/logTypeFilter','All');
  const [productSearch, setProductSearch] = useListState<string>('InventoryView/productSearch','');
  const [onlyProduct,setOnlyProduct]=useListState<string>('InventoryView/onlyProduct','');
  const [productLimit, setProductLimit] = useState(12);
  const [stockFilter, setStockFilter] = useListState<'All' | 'Low' | 'Out' | 'Available'>('InventoryView/stockFilter','All');
  const [logLimit, setLogLimit] = useState(25);
  const [logDateFrom, setLogDateFrom] = useListState<string>('InventoryView/logDateFrom','');
  const [logDateTo, setLogDateTo] = useListState<string>('InventoryView/logDateTo','');
  const [isLedgerFocused, setIsLedgerFocused] = useState(false);
  const [stockCategory,setStockCategory]=useListState<string>('InventoryView/stockCategory','');
  const [stockLocation,setStockLocation]=useListState<string>('InventoryView/stockLocation','');
  const [ledgerProduct,setLedgerProduct]=useListState<string>('InventoryView/ledgerProduct','');
  useEffect(()=>setProductLimit(12),[productSearch,stockFilter,stockCategory,stockLocation]);
  useEffect(()=>setLogLimit(25),[searchTerm,logTypeFilter,logDateFrom,logDateTo,ledgerProduct]);
  const previousShop=React.useRef(taxConfig.activeShopId);
  useEffect(()=>{
    if(previousShop.current===taxConfig.activeShopId)return;
    previousShop.current=taxConfig.activeShopId;
    setOnlyProduct('');setProductSearch('');setStockFilter('All');setStockCategory('');setStockLocation('');setSearchTerm('');setLogTypeFilter('All');setLogDateFrom('');setLogDateTo('');setLedgerProduct('');setProductLimit(12);setLogLimit(25);},[taxConfig.activeShopId]);

  useEffect(()=>{
    if(!focusProduct)return;
    const p=products.find(item=>item.id===focusProduct.id&&item.shopId===taxConfig.activeShopId);
    if(!p)return;
    setProductSearch('');setStockFilter('All');setStockCategory('');setStockLocation('');
    setOnlyProduct(p.id);setIsLedgerFocused(false);
    document.querySelector('[aria-label="Find shelf stock product"]')?.scrollIntoView({block:'center'});
  },[focusProduct]);

  // Manual Adjust Modal
  const [isAdjustOpen, setIsAdjustOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qtyDifference, setQtyDifference] = useState<number>(0);
  const [adjustUnitId, setAdjustUnitId] = useState('');
  const adjustmentProduct = products.find(p=>p.id===selectedProductId);
  const stockPacks=(p:Product,units:number)=>{
    if(!Number.isSafeInteger(units)||units<0||units>2147483647)return null;
    return p.sharedStockUnits?.units.filter(u=>Number.isSafeInteger(u.baseUnits)&&u.baseUnits>1).map(u=>(
      <small key={u.id} className="block text-xs text-slate-600 tabular-nums">{Math.floor(units/u.baseUnits)} {u.label} + {units%u.baseUnits} {p.sharedStockUnits?.baseUnit}</small>
    ));
  };
  const adjustmentUnit = adjustmentProduct?.sharedStockUnits?.units.find(u=>u.id===adjustUnitId);
  const baseDifference = qtyDifference * (adjustmentUnit?.baseUnits ?? 1);
  const [adjustType, setAdjustType] = useState<'Stock In' | 'Stock Out' | 'Stock Adjust' | 'Return'>('Stock Adjust');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const adjustmentLock=useRef(false);
  const discard=useConfirmationDialog();
  const [reviewRequired,setReviewRequired]=useState(false);
  const [originalStock,setOriginalStock]=useState<{id:string;shopId:string|undefined;quantity:number;packaging:string}|null>(null);


  const packagingSignature=(p:Product)=>JSON.stringify({shared:p.sharedStockUnits??null,variants:(p.variants||[]).map(v=>({id:v.id,quantity:v.quantity}))});
  const selectAdjustmentProduct=(id:string)=>{
    const p=products.find(item=>item.id===id);
    setOriginalStock(p?{id:p.id,shopId:taxConfig.activeShopId,quantity:p.quantity,packaging:packagingSignature(p)}:null);
    setSelectedProductId(id);setAdjustUnitId('');setQtyDifference(0);setReason('');
  };
  const adjustmentDirty=!!(adjustUnitId||qtyDifference!==0||adjustType!=='Stock Adjust'||reason);
  const finishStockAdjustmentDraft=useWorkCopy('Stock adjustment',isAdjustOpen,{selectedProductId,qtyDifference,adjustUnitId,adjustType,reason},undefined,false,adjustmentDirty);
  const stockChanged=!!adjustmentProduct&&(!originalStock||originalStock.id!==adjustmentProduct.id||originalStock.shopId!==taxConfig.activeShopId||originalStock.quantity!==adjustmentProduct.quantity||originalStock.packaging!==packagingSignature(adjustmentProduct));

  // Validate Operator Role for Adjustments
  const canAdjust = ['Super Admin', 'Store Manager', 'Inventory Staff'].includes(currentRole);

  const adjustmentIssue = !canAdjust ? 'You do not have permission to adjust stock.'
    : reviewRequired ? 'Adjustment outcome unconfirmed. Review recorded stock and movement history before making another adjustment.'
    : !adjustmentProduct ? 'Select a product.'
    : stockChanged ? 'Stock or packaging changed. Close and reopen the adjustment after reviewing current stock.'
    : (adjustmentProduct.variants||[]).length>0 ? 'Adjust the individual variant quantities in the product editor.'
    : adjustmentProduct.sharedStockUnits && !adjustmentUnit ? 'Select an adjustment U/M.'
    : !Number.isSafeInteger(qtyDifference) || qtyDifference === 0 ? 'Enter a non-zero whole quantity.'
    : adjustType === 'Stock Out' && qtyDifference > 0 ? 'Stock Out requires a negative quantity.'
    : (adjustType === 'Stock In' || adjustType === 'Return') && qtyDifference < 0 ? 'Stock In and Return require a positive quantity.'
    : !Number.isSafeInteger(baseDifference) || !Number.isSafeInteger(adjustmentProduct.quantity + baseDifference) || adjustmentProduct.quantity + baseDifference > 2147483647 ? 'Stock quantity exceeds the supported range.'
    : adjustmentProduct.quantity + baseDifference < 0 ? 'Insufficient stock for this adjustment.'
    : !reason.trim() ? 'Enter an audit reason.'
    : '';

  const closeAdjustment=async()=>{
    if(isSubmitting||adjustmentLock.current||discard.request)return;
    if(!reviewRequired&&adjustmentDirty&&!await discard.ask({title:'Discard stock adjustment draft?',message:'This adjustment has not been submitted. Keep editing or discard the unrecorded details. Discarding will not change stock.',confirmLabel:'Discard draft',destructive:true}))return;
    if(adjustmentLock.current)return;
    if(reviewRequired){
      setLedgerProduct(selectedProductId);setSearchTerm('');setLogTypeFilter('All');setLogDateFrom('');setLogDateTo('');setLogLimit(25);setIsLedgerFocused(true);
      notify.warning('Review the current stock and recorded movements. Refresh records if needed before entering another adjustment.');
    }
    setIsAdjustOpen(false);selectAdjustmentProduct('');setAdjustType('Stock Adjust');setReviewRequired(false);
  };
  useEffect(()=>{
    if(!isAdjustOpen||isSubmitting||discard.request)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();void closeAdjustment();
    };
    document.addEventListener('keydown',keydown);return ()=>document.removeEventListener('keydown',keydown);
  });
  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting||adjustmentLock.current||discard.request||reviewRequired) return;
    if (adjustmentIssue || !adjustmentProduct || !originalStock) {
      notify.warning(adjustmentIssue || 'Select a product.');
      return;
    }
    const newQty = adjustmentProduct.quantity + baseDifference;
    adjustmentLock.current=true;
    setIsSubmitting(true);

    try {
      await onEditProduct(selectedProductId, {
        quantity: newQty,
        expectedStockQuantity: originalStock.quantity,
        reason: `${adjustType}: ${adjustmentUnit ? `${qtyDifference} ${adjustmentUnit.label} (${baseDifference} base units); ` : ''}${reason.trim()}`,
        user: currentUser,
      });
      finishStockAdjustmentDraft();notify.success('Inventory adjustment saved with audit reason.');
      setIsAdjustOpen(false);
      setSelectedProductId('');
      setQtyDifference(0);
      setReason('');
    } catch (err) {
      setReviewRequired(true);
      notify.error('Adjustment not confirmed. Do not repeat it before reviewing stock and movement history: ' + err);
    } finally {
      adjustmentLock.current=false;
      setIsSubmitting(false);
    }
  };

  const handleOpenAdjustForProduct = (productId: string) => {
    if(isAdjustOpen||isSubmitting||adjustmentLock.current||discard.request)return;
    if (!canAdjust) {
      notify.error('Permission Denied: Your active security clearance restricts manual audit updates.');
      return;
    }
    selectAdjustmentProduct(productId);
    setReviewRequired(false);
    setAdjustType('Stock Adjust');
    setIsAdjustOpen(true);
  };

  useResumeForm(isAdjustOpen?{selectedProductId,qtyDifference,adjustUnitId,adjustType,reason,originalStock}:null,saved=>{
    if(!canAdjust)return;
    const p=products.find(item=>item.id===saved.selectedProductId);
    if(saved.selectedProductId&&(!p||saved.originalStock?.shopId!==taxConfig.activeShopId||
      saved.originalStock?.quantity!==p.quantity||saved.originalStock?.packaging!==packagingSignature(p))){
      notify.warning('Stock changed. Review unfinished entries and current quantities before adjusting.');return;
    }
    setOriginalStock(saved.originalStock);setSelectedProductId(saved.selectedProductId);
    setQtyDifference(saved.qtyDifference);setAdjustUnitId(saved.adjustUnitId);setAdjustType(saved.adjustType);
    setReason(saved.reason);setIsAdjustOpen(true);
  },isSubmitting||reviewRequired);
  // Filter Stock Ledger Logs
  const filteredLogs = stockLogs.filter((log) => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const matchesSearch = [log.productName, log.productId, log.reason, log.user, log.referenceId, log.type]
      .some((field) => String(field || '').toLowerCase().includes(normalizedSearch));
    const matchesType = logTypeFilter === 'All' || log.type === logTypeFilter;
    const matchesDate = (!logDateFrom&&!logDateTo)||inReportPeriod(log.date,logDateFrom,logDateTo);
    return matchesSearch && matchesType && matchesDate && (!ledgerProduct||log.productId===ledgerProduct);
  });
  const ledgerProducts=Array.from(new Map([...stockLogs.map(log=>[log.productId,log.productName] as const),...products.map(p=>[p.id,p.name] as const)]).entries()).sort((a,b)=>a[1].localeCompare(b[1]));
  const categories=Array.from(new Set(products.map(p=>p.category).filter(Boolean))).sort();
  const locations=Array.from(new Set(products.map(p=>p.location?.trim()||'').filter(Boolean))).sort();


  const ledgerReport = ():BusinessReport => ({
    title:'Stock movement ledger',filename:'ars-stock-movements',period:(logDateFrom||'All dates')+' to '+(logDateTo||'Latest')+' | '+logTypeFilter+' | '+(ledgerProduct?'Product: '+(ledgerProducts.find(([id])=>id===ledgerProduct)?.[1]||ledgerProduct):'All products'),
    headers:['Date','Product ID','Product','Type','Quantity','Operator','Reason','Reference'],
    rows:filteredLogs.map(log=>[reportTime(log.date),log.productId,log.productName,log.type,Number(log.quantity),log.user,log.reason,log.referenceId||'']),
    summary:[{label:'Matching movements',value:filteredLogs.length},{label:'Distinct products',value:new Set(filteredLogs.map(log=>log.productId)).size}]
  });

  const matchingProducts = products.filter(p => (!onlyProduct||p.id===onlyProduct)&&(!stockCategory||p.category===stockCategory)&&(!stockLocation||(p.location?.trim()||'')===stockLocation)&&[p.name,p.sku,p.barcode,p.internalCode,p.location,p.category,...(p.variants||[]).flatMap(v=>[v.name,v.sku,v.barcode])].some(v=>String(v||'').toLowerCase().includes(productSearch.trim().toLowerCase())) && (stockFilter==='All' || (stockFilter==='Out' ? p.quantity<=0 : stockFilter==='Low' ? p.quantity>0 && p.quantity<=p.reorderLevel : p.quantity>0 && p.quantity>p.reorderLevel)));
  const stockCounts = { All: products.length, Low: products.filter(p=>p.quantity>0 && p.quantity<=p.reorderLevel).length, Out: products.filter(p=>p.quantity<=0).length, Available: products.filter(p=>p.quantity>0 && p.quantity>p.reorderLevel).length };
  const stockReport=():BusinessReport=>({
    title:'Stock overview',filename:'ars-stock-overview',period:'Current stock | '+stockFilter+' | '+(stockCategory||'All categories')+' | '+(stockLocation||'All shelves')+(productSearch.trim()?' | Search: '+productSearch.trim():''),
    headers:['Product code','Product','Category','Shelf','Recorded quantity','Recorded base U/M','Reorder level','Stock status'],
    rows:matchingProducts.map(p=>[p.sku,p.name,p.category,p.location||'Not assigned',p.quantity,p.sharedStockUnits?.baseUnit||'Not recorded',p.reorderLevel,p.quantity<=0?'Out of stock':p.quantity<=p.reorderLevel?'Low stock':'Healthy stock']),
    summary:[{label:'Matching products',value:matchingProducts.length},{label:'Low stock',value:matchingProducts.filter(p=>p.quantity>0&&p.quantity<=p.reorderLevel).length},{label:'Out of stock',value:matchingProducts.filter(p=>p.quantity<=0).length}]
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2"><button type="button" aria-pressed={!isLedgerFocused} onClick={()=>setIsLedgerFocused(false)} className={!isLedgerFocused?"rounded-lg bg-[#182a45] px-4 py-2 text-xs font-bold text-white":"rounded-lg px-4 py-2 text-xs font-semibold text-slate-600"}>Stock overview</button><button type="button" aria-pressed={isLedgerFocused} onClick={()=>setIsLedgerFocused(true)} className={isLedgerFocused?"rounded-lg bg-[#182a45] px-4 py-2 text-xs font-bold text-white":"rounded-lg px-4 py-2 text-xs font-semibold text-slate-600"}>Movement history</button><span className="ml-auto px-2 text-xs text-slate-500">{products.length} {products.length===1?'product':'products'} · {products.filter(p=>p.quantity<=p.reorderLevel).length} low or out of stock</span></div>
      {/* Stock overview */}
      <div className="space-y-2">
        <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-xs">
          <h3 className="font-heading font-medium text-slate-900 text-sm mb-1">
            Stock overview
          </h3>
          <p className="text-[11px] text-slate-500 mb-4">
            Check quantities and record authorized adjustments. Edit prices and selling units in Products.
          </p>

          {onlyProduct&&<button className="ars-outline mb-2" onClick={()=>setOnlyProduct('')}>Selected item · Show all stock ×</button>}
          <div className="mb-2 flex flex-wrap gap-2" aria-label="Filter by stock status">
            {(["All","Available","Low","Out"] as const).map(status=><button key={status} type="button" aria-pressed={stockFilter===status} onClick={()=>{setOnlyProduct('');setStockFilter(status);setProductLimit(12);}} className={"rounded-lg border px-3 py-2 text-xs font-semibold "+(stockFilter===status?"border-indigo-600 bg-indigo-50 text-indigo-800":"border-slate-200 text-slate-600")}>{status==="Low"?"Low stock":status==="Out"?"Out of stock":status==="Available"?"Healthy stock":"All products"} ({stockCounts[status]})</button>)}
          </div>
          <div className="flex flex-wrap items-end gap-2 mb-2"><label className="min-w-[180px] flex-1 text-xs font-semibold text-slate-600">Search<input type="search" aria-label="Find shelf stock product" value={productSearch}
            onChange={event=>{setOnlyProduct('');setProductSearch(event.target.value);setProductLimit(12);}}
            placeholder="Find product, SKU, barcode or shelf..." className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"/></label>
          <label className="text-xs font-semibold text-slate-600">Category<select aria-label="Stock category" value={stockCategory} onChange={e=>setStockCategory(e.target.value)} className="block max-w-[220px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="">All categories</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Shelf<select aria-label="Stock shelf" value={stockLocation} onChange={e=>setStockLocation(e.target.value)} className="block max-w-[180px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="">All shelves</option>{locations.map(c=><option key={c}>{c}</option>)}</select></label>
          <button type="button" onClick={()=>{setOnlyProduct('');setProductSearch('');setStockFilter('All');setStockCategory('');setStockLocation('');setProductLimit(12);}} className="rounded-lg border px-3 py-2 text-xs font-semibold">Clear filters</button></div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2"><span className="text-xs text-slate-600">Showing {Math.min(productLimit,matchingProducts.length)} of {matchingProducts.length} matching {matchingProducts.length===1?'product':'products'}</span><ReportExportMenu report={stockReport} settings={taxConfig}/></div>
          <div className="ars-stock-list">
            {matchingProducts.slice(0,productLimit).map((p) => {
              const isLow = p.quantity <= p.reorderLevel;
              const isOut = p.quantity <= 0;

              return (
                <div
                  key={p.id}
                  id={`shelf-audit-item-${p.id}`}
                  className="ars-stock-row"
                >
                  <div className="ars-stock-product">
                    <p className="font-semibold text-sm text-slate-900">{p.name}</p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>SKU <span className="font-mono">{p.sku || 'Not assigned'}</span></span>
                      <span>Shelf {p.location || 'Not assigned'}</span>
                    </div>
                  </div>
                  <div className="ars-stock-count">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold tabular-nums text-slate-900">
                        Qty: {p.quantity} {p.sharedStockUnits?.baseUnit || ''}
                      </span>
                      <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                        isOut ? 'bg-rose-100 text-rose-700' : isLow ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-800'
                      }`}>
                        {isOut ? 'Out of stock' : isLow ? 'Low stock' : 'Healthy stock'}
                      </span>
                    </div>
                    {p.sharedStockUnits?.units.filter(u=>Number.isSafeInteger(u.baseUnits)&&u.baseUnits>1).map(u=>(
                      <p key={u.id} className="mt-1 text-xs tabular-nums text-slate-600">
                        {Math.floor(p.quantity/u.baseUnits)} {u.label} equivalents + {p.quantity%u.baseUnits} {p.sharedStockUnits?.baseUnit}
                      </p>
                    ))}
                  </div>
                  <div className="ars-stock-actions">
                    <button type="button" aria-label={`View stock history for ${p.name}`} onClick={()=>{setLedgerProduct(p.id);setSearchTerm('');setLogTypeFilter('All');setLogDateFrom('');setLogDateTo('');setLogLimit(25);setIsLedgerFocused(true);}} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100">History</button>
                    {recordStock&&p.status!=='Inactive'&&p.shopId===taxConfig.activeShopId&&<>
                      <button type="button" className="ars-outline" aria-label={'Count stock for '+p.name} onClick={()=>recordStock(p.id,'Stock count')}>Count</button>
                      <button type="button" className="ars-outline" aria-label={'Record damage for '+p.name} onClick={()=>recordStock(p.id,'Damage')}>Damage</button>
                    </>}
                    {canAdjust && (
                      <button
                        type="button" aria-label={`Adjust stock for ${p.name}`}
                        id={`btn-adjust-qty-${p.id}`}
                        onClick={() => handleOpenAdjustForProduct(p.id)}
                        className="rounded-lg bg-[#182a45] px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                      >
                        Adjust
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {matchingProducts.length===0 && <div className="col-span-full rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-600">No products match these filters. <button type="button" className="font-semibold text-indigo-700 underline" onClick={()=>{setOnlyProduct('');setProductSearch('');setStockFilter('All');setStockCategory('');setStockLocation('');setProductLimit(12);}}>Clear filters</button></div>}
            {matchingProducts.length>productLimit&&<button type="button"
              onClick={()=>setProductLimit(v=>v+12)}
              className="col-span-full w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold">
              Show more shelf products ({matchingProducts.length-productLimit} remaining)
            </button>}
          </div>
        </div>
      </div>

      {/* RIGHT: Detailed Logs Ledger Chronology (7 cols) */}
      {isLedgerFocused&&createPortal(
        <SidePanelFrame id="ars-stock-ledger-workspace" aria-label="Full stock movement history">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-2 p-3">
        {/* Logs Timeline Search Controls */}
        <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-xs space-y-2">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-heading font-medium tracking-tight text-slate-900">
                Stock Ledger & Movement History
              </h2>
              <button type="button" title="Close stock history" id="ars-stock-ledger-focus-toggle" onClick={() => setIsLedgerFocused(false)}
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100">
                <ReturnLabel destination="inventory"/>
              </button>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Audits warehouse intake logs and points-of-sale deduction feeds.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
              <input
                id="ledger-search-input" aria-label="Search stock history by keyword or operator"
                type="text"
                placeholder="Search ledger by keyword or operator..."
                value={searchTerm}
                onChange={(e) => {setSearchTerm(e.target.value);setLogLimit(25);}}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 text-slate-850 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-sans"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Sliders className="w-3.5 h-3.5 text-slate-400" />
              <select
                id="ledger-type-filter" aria-label="Filter stock movements by type"
                value={logTypeFilter}
                onChange={(e) => {setLogTypeFilter(e.target.value);setLogLimit(25);}}
                className="bg-slate-50 border border-slate-200 p-1.5 rounded-lg text-xs font-sans text-slate-700 focus:outline-none"
              >
                <option value="All">All Movements</option>
                <option value="Stock In">Stock In (+)</option>
                <option value="Stock Out">Stock Out (-)</option>
                <option value="Stock Adjust">Adjustments (*)</option>
                <option value="Return">Returns</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <div><label htmlFor="ledger-from" className="block text-xs font-semibold text-slate-600">From date</label>
            <input id="ledger-from" type="date" value={logDateFrom}
              onChange={event => setLogDateFrom(event.target.value)}
              className="rounded-lg border border-slate-200 p-2 text-xs" /></div>
          <div><label htmlFor="ledger-to" className="block text-xs font-semibold text-slate-600">To date</label>
            <input id="ledger-to" type="date" value={logDateTo}
              onChange={event => setLogDateTo(event.target.value)}
              className="rounded-lg border border-slate-200 p-2 text-xs" /></div>
          <label className="text-xs font-semibold text-slate-600">Product<select aria-label="Filter movement history by product" value={ledgerProduct} onChange={e=>setLedgerProduct(e.target.value)} className="block max-w-[240px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="">All products</option>{ledgerProducts.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <span className="mr-auto text-xs font-semibold text-slate-600">Showing {Math.min(logLimit,filteredLogs.length)} of {filteredLogs.length} movements</span>
          <button type="button" onClick={() => {setSearchTerm(''); setLogTypeFilter('All'); setLogDateFrom(''); setLogDateTo(''); setLedgerProduct(''); setLogLimit(25);}}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50">
            Clear filters
          </button>
          <ReportExportMenu report={ledgerReport} settings={taxConfig}/>
        </div>

        {/* Chronological log feed */}
        <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
          <div className={isLedgerFocused ? 'max-h-[58dvh] overflow-auto overscroll-contain' : 'overflow-x-auto'}>
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="bg-slate-50/75 border-b border-slate-100 text-slate-500 font-medium font-sans">
                  <th className="px-3 py-2">Timestamp</th>
                  <th className="px-3 py-2">Target Product</th>
                  <th className="px-3 py-2">Action Type</th>
                  <th className="px-3 py-2 text-right">Adjustment Quantity</th>
                  <th className="px-3 py-2">Operator</th>
                  <th className="px-3 py-2">Reason Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-sans">
                {filteredLogs.slice(0,logLimit).map((log) => {
                  const qtyVal = Number(log.quantity);
                  const isPos = qtyVal > 0;

                  return (
                    <tr key={log.id} className="hover:bg-slate-50/50 transition duration-150 text-[11px]">
                      <td className="px-3 py-2 text-slate-400 font-mono">
                        {reportDay(log.date)} <br />
                        {new Date(log.date).toLocaleTimeString('en-GB',{timeZone:'Asia/Colombo'})}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900 max-w-xs truncate" title={log.productName}>
                          {log.productName}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[9px] font-mono font-bold ${
                            log.type === 'Stock In'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : log.type === 'Stock Out'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : log.type === 'Return'
                              ? 'bg-blue-50 text-blue-800 border border-blue-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {log.type}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold">
                        <span className={isPos ? 'text-emerald-600' : 'text-rose-600'}>
                          {isPos ? '+' : ''}
                          {log.quantity}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-600 font-medium">{log.user}</td>
                      <td className="px-3 py-2 text-slate-500 font-mono leading-snug max-w-xs">{log.reason}</td>
                    </tr>
                  );
                })}

                {filteredLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center py-24 text-slate-400 font-sans">
                      <History className="w-11 h-11 mx-auto text-slate-200" />
                      <p className="text-sm font-semibold mt-2">No matching stock movements</p>
                      <p className="text-xs text-slate-500">Adjust your filters or view recorded stock movements.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredLogs.length>logLimit&&<div className="border-t border-slate-100 p-3 text-center">
            <button type="button" onClick={()=>setLogLimit(v=>v+25)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold">
              Show more stock movements ({filteredLogs.length-logLimit} remaining)
            </button>
          </div>}
        </div>
        </div>
        </SidePanelFrame>,document.body
      )}

      {discard.request&&<ConfirmationDialog request={discard.request} onDecision={discard.settle}/>}
      {/* ADJUST QUANTITY OVERLAY MODAL */}
      {isAdjustOpen && createPortal(
        <div id="adjust-dialog-backdrop" className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-[120]">
          <EditorDialogFrame compact title="Stock adjustment" subtitle="Review the stock change and record the audit reason." section="Inventory" closeLabel="Close stock adjustment" busy={isSubmitting} onClose={()=>void closeAdjustment()}>
            <form id="ars-stock-adjustment-editor" onSubmit={handleSubmitAdjustment} className="min-h-0 flex flex-1 flex-col text-sm font-sans">
              <fieldset disabled={isSubmitting||reviewRequired} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
              <div>
                <label htmlFor="adjust-prod-select" className="block text-slate-700 font-semibold mb-1">Select Product *</label>
                <select
                  id="adjust-prod-select"
                  value={selectedProductId}
                  disabled={adjustmentDirty}
                  onChange={(e) => selectAdjustmentProduct(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded text-xs focus:outline-none focus:border-amber-500"
                >
                  <option value="">-- Choose Hardware SKU --</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Current Qty: {p.quantity})
                    </option>
                  ))}
                </select>
              </div>

              {adjustmentDirty&&<p className="text-xs text-slate-600">To change product, discard this draft and open a new adjustment.</p>}
              {adjustmentProduct&&<div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">Current recorded stock</p><strong className="text-lg tabular-nums">{adjustmentProduct.quantity} {adjustmentProduct.sharedStockUnits?.baseUnit||'units'}</strong>{stockPacks(adjustmentProduct,adjustmentProduct.quantity)}</div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Proposed stock</p><strong className="text-lg tabular-nums">{!stockChanged&&!reviewRequired&&Number.isSafeInteger(baseDifference)&&(!adjustmentProduct.sharedStockUnits||!!adjustmentUnit)&&adjustmentProduct.quantity+baseDifference>=0&&adjustmentProduct.quantity+baseDifference<=2147483647?adjustmentProduct.quantity+baseDifference:'—'} {adjustmentProduct.sharedStockUnits?.baseUnit||'units'}</strong>{!stockChanged&&!reviewRequired&&adjustmentUnit&&stockPacks(adjustmentProduct,adjustmentProduct.quantity+baseDifference)}</div></div>}
              {adjustmentProduct?.sharedStockUnits && <label className="block text-slate-500 font-semibold">Adjustment U/M
                <select required value={adjustUnitId} onChange={e=>setAdjustUnitId(e.target.value)} className="w-full border rounded p-2">
                  <option value="">Select U/M</option>
                  {adjustmentProduct.sharedStockUnits.units.map(u=><option key={u.id} value={u.id}>{u.label} ({u.baseUnits} base units)</option>)}
                </select>
              </label>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="adjust-qty-diff" className="block text-slate-700 font-semibold mb-1">Quantity change ({adjustmentUnit?.label || 'base stock units'}) *</label>
                  <input
                    id="adjust-qty-diff"
                    type="number"
                    value={qtyDifference}
                    onChange={(e) => setQtyDifference(Number(e.target.value))}
                    placeholder="e.g. +11 or -4"
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                  />
                  <span className="text-xs text-slate-600 block mt-1">Subtract with a minus sign, for example −4. {adjustmentUnit && `Converted change: ${baseDifference} base units.`}</span>
                </div>

                <div>
                  <label htmlFor="adjust-type-select" className="block text-slate-700 font-semibold mb-1">Adjustment Type</label>
                  <select
                    id="adjust-type-select"
                    value={adjustType}
                    onChange={(e) => setAdjustType(e.target.value as typeof adjustType)}
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 text-xs"
                  >
                    <option value="Stock Adjust">Adjust by difference</option>
                    <option value="Stock In">Stock In (+)</option>
                    <option value="Stock Out">Stock Out (-)</option>
                    <option value="Return">Return (stock only)</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="adjust-reason-input" className="block text-slate-700 font-semibold mb-1">Reason for adjustment *</label>
                <input
                  id="adjust-reason-input"
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Floor stock recount verified visual checklist"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                />
              </div>

              {adjustmentIssue && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">{adjustmentIssue}</p>}
              {adjustType==='Return'&&<p className="text-xs text-slate-600">Stock-only adjustment. Use the sales return workflow for invoice returns, refunds and customer account changes.</p>}
              {adjustmentProduct && !adjustmentIssue && (
                <div className="bg-amber-50/50 border border-amber-200 p-2.5 rounded text-[10px] text-slate-600 font-sans leading-relaxed">
                  <strong>Stock after adjustment:</strong> <br />
                  Quantity changes from{' '}
                  <strong className="font-mono">
                    {products.find((p) => p.id === selectedProductId)?.quantity || 0}
                  </strong>{' '}
                  to{' '}
                  <strong className="font-mono">
                    {(products.find((p) => p.id === selectedProductId)?.quantity || 0) + baseDifference}
                  </strong>
                  .
                </div>
              )}

              </fieldset>
              <div className="shrink-0 border-t border-slate-200 bg-white p-4 flex flex-wrap gap-3">
                <p role="status" className="w-full text-xs text-slate-600">{reviewRequired?'Review required before retrying':adjustmentDirty?'Unrecorded adjustment':'No changes to draft'}</p>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={()=>void closeAdjustment()}
                  className="flex-1 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                >
                  {reviewRequired?'Review stock history':'Cancel'}
                </button>
                <button
                  id="btn-confirm-adjust"
                  type="submit"
                  disabled={isSubmitting || !!adjustmentIssue}
                  className="flex-1 py-2.5 text-sm font-bold text-white bg-[#182a45] hover:bg-slate-700 rounded-lg shadow-sm hover:shadow-md transition disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? 'Adjusting Ledger...' : 'Apply adjustment'}
                </button>
              </div>
            </form>
          </EditorDialogFrame>
        </div>, document.body
      )}
    </div>
  );
}
