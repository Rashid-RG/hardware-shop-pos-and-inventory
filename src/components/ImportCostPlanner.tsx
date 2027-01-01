import {TaskLink} from './WorkflowLinks';
import type {PurchaseOrder} from '../types';
import {useResumeForm} from './WorkspaceResume';
import {useWorkCopy} from './WorkRecovery';
import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Plus, Trash2, ShieldCheck } from 'lucide-react';
import { estimateImportLandedCost, isEmptyImportEstimate, type ImportLine } from '../utils/importLandedCost';

const formatLkr = (value: number) => new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const newLine = (): ImportLine => ({ sku: '', description: '', quantity: 1, unitForeign: 0 });

type Currency = 'CNY' | 'USD' | 'LKR';
type Rate = {value:string; loading?:boolean; manual?:boolean; date?:string; failed?:boolean};
const initialRate = (currency:Currency):Rate => currency==='LKR' ? {value:'1'} : {value:'',loading:true};

export default function ImportCostPlanner({authToken,shopId,orders=[]}:{authToken:string;shopId:string;orders?:PurchaseOrder[]}) {
  const [orderId,setOrderId]=useState('');
  const available=orders.filter(o=>o.shopId===shopId&&['Ordered','Pending'].includes(o.status));
  const [currency, setCurrency] = useState<Currency>('CNY');
  const [rate, setRate] = useState<Rate>(()=>initialRate('CNY'));
  const exchangeRateLkr = Number(rate.value);
  const [freightLkr, setFreightLkr] = useState(0);
  const [dutiesLkr, setDutiesLkr] = useState(0);
  const [clearanceLkr, setClearanceLkr] = useState(0);
  const [otherLkr, setOtherLkr] = useState(0);
  const [lines, setLines] = useState<ImportLine[]>([newLine()]);
  const [workspace, setWorkspace] = useState<'input'|'estimate'>('input');
  const estimate = {currency,exchangeRateLkr,freightLkr,dutiesLkr,clearanceLkr,otherLkr,lines};
  // Looking up a price is not an edit. A typed rate or any item/cost still needs a draft.
  const hasDetails = !isEmptyImportEstimate({...estimate,exchangeRateLkr:1});
  // Retiring an empty draft clears its old bookmark. Save the new currency afterwards.
  useWorkCopy('Import estimate',true,estimate,undefined,false,hasDetails || (!!rate.manual && rate.value!==''));
  useResumeForm({...estimate,workspace,rateDate:rate.date,manualRate:rate.manual},s=>{
    setCurrency(s.currency);
    const saved = Number(s.exchangeRateLkr);
    const keep = s.currency!=='LKR' && saved>0 && (s.manualRate || !isEmptyImportEstimate({
      currency:s.currency,exchangeRateLkr:1,freightLkr:s.freightLkr,dutiesLkr:s.dutiesLkr,
      clearanceLkr:s.clearanceLkr,otherLkr:s.otherLkr,lines:s.lines
    }) || (!s.rateDate && saved!==1));
    setRate(keep ? {value:String(saved),date:s.rateDate,manual:!s.rateDate} : initialRate(s.currency));
    setFreightLkr(s.freightLkr);
    setDutiesLkr(s.dutiesLkr);setClearanceLkr(s.clearanceLkr);setOtherLkr(s.otherLkr);
    setLines(s.lines);setWorkspace(s.workspace);
  });

  useEffect(()=>{
    if (!rate.loading || currency==='LKR') return;
    const controller = new AbortController();
    // A manual edit, restored form or currency switch always wins over a pending response.
    const apply = (next:Rate) => setRate(current=>current===rate ? next : current);
    const timer = window.setTimeout(async()=>{
      try {
        const response = await fetch('/api/ars/import-rate/'+currency, {
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(7000)]),cache:'no-store',
          headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId}
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (data.base!==currency || data.quote!=='LKR' || !Number.isFinite(data.rate) ||
            data.rate<=0 || data.rate>100000 || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) throw Error();
        if (!controller.signal.aborted) apply({value:String(data.rate),date:data.date});
      } catch {
        if (!controller.signal.aborted) apply({...rate,loading:false,failed:true});
      }
    },100);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[rate,currency,authToken,shopId]);

  const rateNote = currency==='LKR' ? 'LKR is the home currency.' :
    rate.date ? 'Frankfurter reference · '+rate.date : rate.value ? 'Manual rate' : '';
  const result = useMemo(() => {
    try {
      return { estimate: estimateImportLandedCost({ currency, exchangeRateLkr, freightLkr, dutiesLkr, clearanceLkr, otherLkr, lines }), error: '' };
    } catch (error) {
      return { estimate: null, error: (error as Error).message };
    }
  }, [currency, exchangeRateLkr, freightLkr, dutiesLkr, clearanceLkr, otherLkr, lines]);
  const edit = (index: number, patch: Partial<ImportLine>) => setLines((previous) => previous.map((row, i) => i === index ? { ...row, ...patch } : row));
  const numberInput = (label: string, value: number, setValue: (value: number) => void) => (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <input type="number" min="0" step="any" value={value} onChange={(e) => setValue(Number(e.target.value))} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-200" />
    </label>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
        <button type="button" aria-pressed={workspace==='input'} onClick={()=>setWorkspace('input')} className={workspace==='input'?'rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white':'rounded-lg px-3 py-2 text-xs font-semibold text-slate-600'}>Shipment costs &amp; items</button>
        <button type="button" aria-pressed={workspace==='estimate'} onClick={()=>setWorkspace('estimate')} className={workspace==='estimate'?'rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white':'rounded-lg px-3 py-2 text-xs font-semibold text-slate-600'}>Landed cost estimate</button>
        <span className="ml-auto text-xs text-slate-500">Planning only · no stock or accounting posting</span>
      </div>
      <div hidden={workspace!=='input'}><div className="grid gap-3 xl:grid-cols-[1fr_1fr]">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <h3 className="text-base font-bold">Shipment cost assumptions</h3>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">Supplier invoice currency
              <select value={currency} onChange={(e) => { const next = e.target.value as Currency; setCurrency(next); setRate(initialRate(next)); }} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                <option value="CNY">CNY · China yuan</option><option value="USD">USD · US dollar</option><option value="LKR">LKR · Sri Lankan rupee</option>
              </select>
            </label>
            <div>
              <label className="block text-xs font-semibold text-slate-700">LKR per 1 {currency}
                <input type="number" min="0" step="any" value={rate.value} readOnly={currency==='LKR'}
                  placeholder={rate.loading?'Getting rate…':'Enter rate'} onChange={e=>setRate({value:e.target.value,manual:true})}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-200" />
              </label>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                <span aria-live="polite">{rateNote} {rate.loading?'Checking latest rate…':rate.failed?
                  (rate.value?'Update unavailable. Rate unchanged.':'Rate unavailable. Enter it manually.') : ''}</span>
                {currency!=='LKR' && !rate.loading && <button type="button" className="font-semibold text-blue-800 underline"
                  onClick={()=>setRate({...rate,loading:true,failed:false})}>{rate.failed?'Retry':rate.manual?'Use latest rate':'Refresh'}</button>}
              </div>
            </div>
            {numberInput('Freight / shipping · LKR', freightLkr, setFreightLkr)}
            {numberInput('Import duties / taxes · LKR', dutiesLkr, setDutiesLkr)}
            {numberInput('Customs clearance · LKR', clearanceLkr, setClearanceLkr)}
            {numberInput('Other landed costs · LKR', otherLkr, setOtherLkr)}
          </div>
          <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-500"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> This is a planning estimate only. Nothing is posted to stock, supplier payments, accounts or partner capital.</p>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-2"><h3 className="font-bold">Import invoice lines</h3><button type="button" onClick={() => setLines((previous) => [...previous, newLine()])} disabled={lines.length >= 100} className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-900 disabled:opacity-50"><Plus className="h-4 w-4" /> Add item</button></div>
          <div className="max-h-[55dvh] space-y-2 overflow-y-auto pr-1">
            {lines.map((line, index) => (
              <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex justify-between gap-2"><span className="text-xs font-bold text-slate-600">Item {index + 1}</span><button type="button" aria-label={`Remove import item ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines((previous) => previous.filter((_, i) => i !== index))} className="text-slate-500 hover:text-rose-600 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button></div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input aria-label="SKU" value={line.sku} onChange={(e) => edit(index, { sku: e.target.value })} placeholder="SKU / item code" className="col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                  <input aria-label="Description" value={line.description} onChange={(e) => edit(index, { description: e.target.value })} placeholder="Product description" className="col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                  <label className="text-xs text-slate-600">Quantity<input type="number" min="1" step="1" value={line.quantity} onChange={(e) => edit(index, { quantity: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-slate-600">Unit price · {currency}<input type="number" min="0" step="any" value={line.unitForeign} onChange={(e) => edit(index, { unitForeign: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" /></label>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div><div className="mt-3 flex justify-end"><button type="button" onClick={()=>setWorkspace('estimate')} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold">Review landed cost estimate →</button></div></div>
      <section hidden={workspace!=='estimate'} className="overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <h3 className="mb-3 flex items-center gap-2 text-base font-bold"><Calculator className="h-5 w-5 text-amber-600" /> Estimated landed costs</h3>
        {currency!=='LKR' && rate.value && <p className="mt-2 text-sm text-slate-600">1 {currency} = {rate.value} LKR · {rateNote}</p>}
        {result.error && <p role="alert" className="rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-900">{!rate.value && rate.loading?'Getting the latest rate…':result.error}</p>}
         {result.estimate && (<>
            <div className="mb-3 flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3 text-xs">
              <label className="min-w-0 flex-1 font-semibold">Use estimate for an import shipment
                <select className="mt-1 w-full rounded-lg border bg-white p-2" value={orderId} onChange={e=>setOrderId(e.target.value)}>
                  <option value="">Choose an open purchase order</option>
                  {available.map(o=><option key={o.id} value={o.id}>{o.poNumber} · {o.supplierName}</option>)}
                </select>
              </label>
              {available.some(o=>o.id===orderId)&&<TaskLink task="shipment" orderId={orderId} label="Review shipment" details={{estimate:{
                currency,exchangeRateLkr:String(exchangeRateLkr),freightLkr:String(freightLkr),customsLkr:String(dutiesLkr),
                clearanceLkr:String(clearanceLkr),notes:'Estimate · '+rateNote+' · '+currency+' at LKR '+rate.value+(otherLkr?' · Other costs excluded (LKR '+otherLkr+')':'')
              }}}/>}
              <p className="w-full text-slate-600">Uses the order’s items and copies the proposed rate, freight, duty and clearance for review. {otherLkr>0?'Other costs must be reviewed separately.':''}</p>
            </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[['Goods converted to LKR', result.estimate.goodsTotalLkr], ['Shipping, duties & clearance', result.estimate.chargesTotalLkr], ['Estimated landed total', result.estimate.grandTotalLkr]].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs font-medium text-slate-600">{label}</p><p className="mt-1 text-lg font-bold text-slate-900">{formatLkr(Number(value))}</p></div>
            ))}
          </div>
          <div className="mt-3 max-h-[55dvh] overflow-auto"><table className="w-full min-w-[630px] text-left text-xs">
            <thead className="sticky top-0 bg-white"><tr className="border-b border-slate-200 text-slate-500"><th className="py-3">SKU</th><th>Qty</th><th>Goods · LKR</th><th>Allocated costs</th><th>Landed total</th><th>Cost per unit · LKR</th></tr></thead>
            <tbody>{result.estimate.detail.map((row, i) => <tr key={i} className="border-b border-slate-100"><td className="py-3 font-semibold">{row.sku}</td><td>{row.quantity}</td><td>{formatLkr(row.baseLkr)}</td><td>{formatLkr(row.allocatedChargesLkr)}</td><td>{formatLkr(row.landedTotalLkr)}</td><td className="font-bold">{formatLkr(row.landedUnitCostLkr)}</td></tr>)}</tbody>
          </table></div>
        </>)}
      </section>
    </div>
  );
}
