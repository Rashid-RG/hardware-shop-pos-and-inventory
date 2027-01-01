import {useReceipts} from '../utils/useReceipts';
import {summarizeCollections} from '../utils/collectionHistory';
import {arrangementLabel,invoiceSplit,retainedByMethod} from '../utils/receiptMetrics';
import {TaskLink,useListState} from './WorkflowLinks';
import {InvoiceCopyLink} from './ShopFinder';
import {useResumeForm} from './WorkspaceResume';
import {ReturnLabel} from './WorkspaceNavigation';
import {sumMoney} from '../utils/invoiceTotals';
import { SidePanelFrame } from './SidePanelFrame';
import { createPortal } from 'react-dom';
import { inReportPeriod, lineProfit, lineRevenue, reportDay, saleProfit, savedSaleUnit } from '../utils/reporting';
import React, { useState, useMemo } from 'react';
import {
  BarChart2,
  Download,
  TrendingUp,
  ShoppingBag,
  Calendar,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { SalesTransaction, Product, ManualExpense, StoreSettings, CustomerCreditPayment } from '../types';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';

interface ReportsViewProps {
  financial?:boolean;
  customerCreditPayments: CustomerCreditPayment[];
  transactions: SalesTransaction[];
  products: Product[];
  manualExpenses: ManualExpense[];
  authToken: string;
  taxConfig: StoreSettings;
}

export default function ReportsView({ financial=false, customerCreditPayments, transactions, products, manualExpenses, authToken, taxConfig }: ReportsViewProps) {
  const currencySymbol = 'Rs. ';
  const amount=(n:number)=>Number(n).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
  const today = reportDay(new Date());
  const branch=taxConfig.shopProfiles?.find(shop=>shop.id===taxConfig.activeShopId)?.name||taxConfig.storeName;
  // Both date bounds are inclusive.
  const startOfPeriod=(days:number)=>reportDay(new Date(Date.now()-(days-1)*86400000));
  const thirtyDaysAgo=startOfPeriod(30);

  const [fromDate, setFromDate] = useListState<string>('ReportsView/fromDate',thirtyDaysAgo);
  const [toDate, setToDate] = useListState<string>('ReportsView/toDate',today);
  const [storedTab, setActiveTab] = useListState<'sales' | 'products' | 'expenses' | 'collections'>('ReportsView/activeTab','sales');
  const activeTab=financial?storedTab:'sales';
  const [summaryOpen,setSummaryOpen]=useState(true);
  const [visibleRows, setVisibleRows] = useState(20);
  const [customerId,setCustomerId]=useListState<string>('ReportsView/customerId','');
  useResumeForm({activeTab,fromDate,toDate,customerId,summaryOpen},saved=>{
    if(!['sales','products','expenses','collections'].includes(saved.activeTab))return;
    setActiveTab(saved.activeTab);setFromDate(saved.fromDate);setToDate(saved.toDate);
    setCustomerId(saved.customerId);setSummaryOpen(saved.summaryOpen);
  });
  const [invoiceSelection,setInvoiceSelection]=useState<{id:string;shopId:string}|null>(null);
  React.useEffect(()=>setInvoiceSelection(null),[taxConfig.activeShopId]);
  const customerOptions=useMemo(()=>{
    const options=new Map<string,string>();
    for(const record of [...transactions,...customerCreditPayments]){
      if(record.shopId===taxConfig.activeShopId&&record.customerId)options.set(record.customerId,record.customerName||record.customerId);
    }
    return [...options.entries()].sort((a,b)=>a[1].localeCompare(b[1]));
  },[transactions,customerCreditPayments,taxConfig.activeShopId]);
  const selectedCustomer=activeTab==='expenses'?'':customerId;
  const customerName=customerOptions.find(([id])=>id===selectedCustomer)?.[1]||'';


  const productCostMap = useMemo(() => new Map(products.map((p) => [p.id, p.costPrice])), [products]);

  const filteredTx = useMemo(() => {
    return transactions.filter(t => inReportPeriod(t.date, fromDate, toDate)&&(!selectedCustomer||t.customerId===selectedCustomer)&&t.shopId===taxConfig.activeShopId);
  }, [transactions, fromDate, toDate,selectedCustomer,taxConfig.activeShopId]);

  const selectedInvoice=activeTab==='sales'&&invoiceSelection?.shopId===taxConfig.activeShopId?filteredTx.find(t=>t.id===invoiceSelection?.id):undefined;

  // Use all loaded payments, not just the report's date range. An invoice
  // payment may have been made months after issue. Never infer a receivable
  // from gross collections without complete return/refund reconciliation.
  const invoicePayments=selectedInvoice&&selectedInvoice.customerId?customerCreditPayments.filter(p=>p.shopId===selectedInvoice.shopId&&p.customerId===selectedInvoice.customerId&&p.invoiceId===selectedInvoice.id).sort((a,b)=>reportDay(b.date).localeCompare(reportDay(a.date))):[];
  const invoicePaymentTotal=invoicePayments.reduce((sum,p)=>sum+Number(p.amount),0);
  React.useEffect(()=>{
    if(!selectedInvoice)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
      event.preventDefault();setInvoiceSelection(null);
    };
    document.addEventListener('keydown',onKey);return ()=>document.removeEventListener('keydown',onKey);
  },[selectedInvoice?.id]);

  const filteredExpenses = useMemo(() => {
    return manualExpenses.filter((e) => inReportPeriod(e.date, fromDate, toDate));
  }, [manualExpenses, fromDate, toDate]);

  const receiptState=useReceipts(financial?authToken:undefined,taxConfig.activeShopId,transactions,customerCreditPayments);
  const collections=receiptState.rows.filter(p=>inReportPeriod(p.date,fromDate,toDate)&&(!selectedCustomer||p.customerId===selectedCustomer)&&p.shopId===taxConfig.activeShopId).sort((a,b)=>reportDay(b.date).localeCompare(reportDay(a.date)));
  const totals=summarizeCollections(collections);
  const collectionMethods=retainedByMethod(collections);
  const calcProfit = (tx: SalesTransaction) => saleProfit(tx, productCostMap);

  const totalRevenue = sumMoney(filteredTx.filter(t=>t.status!=='Refunded').map(t=>t.total));
  const totalProfit = sumMoney(filteredTx.map(calcProfit));
  const totalExpenses = sumMoney(filteredExpenses.map(e=>e.amount));
  const netProfit = sumMoney([totalProfit,-totalExpenses]);
  const refundCount = filteredTx.filter((t) => t.status === 'Refunded').length;

  // Product performance
  const productSales = useMemo(() => {
    const map = new Map<string, { name: string; unit: string; factor: number | null; qty: number; revenue: number; profit: number }>();
    filteredTx.filter((t) => t.status !== 'Refunded').forEach((t) => {
      t.items.forEach((item) => {
        const unit = savedSaleUnit(item) || 'Unknown unit';
        const factor = item.sellingUnitId && Number.isSafeInteger(item.baseUnitsPerSaleUnit) && Number(item.baseUnitsPerSaleUnit)>0 ? Number(item.baseUnitsPerSaleUnit) : null;
        const key = JSON.stringify([item.productId,item.variantId ?? null,item.sellingUnitId ?? null,unit,factor]);
        const existing = map.get(key) || { name: item.productName, unit, factor, qty: 0, revenue: 0, profit: 0 };
        const rev = lineRevenue(item,t.wholesaleMeta?.lineMathVersion);
        map.set(key, {
          name: item.productName, unit, factor,
          qty: existing.qty + item.quantity,
          revenue: sumMoney([existing.revenue,rev]),
          profit: sumMoney([existing.profit,lineProfit(item, productCostMap,t.wholesaleMeta?.lineMathVersion)]),
        });
      });
    });
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [filteredTx, productCostMap]);

  const paymentMethodBreakdown = useMemo(() => {
    const map: Record<string, number> = {};
    filteredTx.filter((t) => t.status !== 'Refunded').forEach((t) => {
      for(const [label,n] of invoiceSplit(t))map[label]=sumMoney([map[label]||0,n]);
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [filteredTx]);

  const filteredReport = (): BusinessReport => {
    const base = {filename:'ars-'+activeTab+'-'+fromDate+'-to-'+toDate,period:fromDate+' to '+toDate+(selectedCustomer?' | Customer: '+(customerName||selectedCustomer):' | All customers')};
    if(!financial)return {...base,title:'Sales transactions',headers:['Invoice','Date','Customer','Total (LKR)','Payment at issue','Status'],
      rows:filteredTx.map(t=>[t.invoiceNumber,reportDay(t.date),t.customerName,t.total,arrangementLabel(t),t.status||'Completed']),moneyColumns:[3],
      summary:[{label:'Recorded billing excluding full refunds (LKR)',value:totalRevenue}]};
    if(activeTab==='collections')return {...base,title:'Customer payment collections',
      period:base.period+' | Original receipt dates. Review rows excluded from retained receipts.',
      headers:['Date','Reference','Customer','Invoice','Method','Status','Recorded by','Original (LKR)','Retained (LKR)'],
      rows:collections.map(p=>[reportDay(p.date),p.id,p.customerName,p.receiptSnapshot?.invoiceNumber||p.invoiceId||'Account payment',p.paymentMethod,p.classification,p.createdBy||'Not recorded',p.amount,
        p.classification==='Received'||p.classification==='Partially refunded'?sumMoney([p.amount,-p.itemRefund]):p.classification==='Review'?'':0]),
      moneyColumns:[7,8],summary:[{label:'Retained receipts (LKR)',value:totals.received},{label:'Refunds (LKR)',value:totals.refunded},{label:'Advance allocations (LKR)',value:totals.allocated},{label:'Review required',value:totals.reviewCount}]};
    const operationalNote='Operational estimate: excludes fully refunded invoices from totals; partial returns not deducted; missing historical costs may use catalogue estimates. Not reconciled accounting profit.';
    if(activeTab==='sales') return {...base,title:'Sales performance report',period:base.period+' | '+operationalNote,csvPreamble:[['Scope',operationalNote]],headers:['Invoice','Date','Customer','Sales Representative','Items','Subtotal (LKR)','Tax (LKR)','Discount (LKR)','Invoice total incl. tax (LKR)','Estimated profit (LKR)','Payment','Status','Billing prices','Paper reference','Original date'],rows:filteredTx.map(t=>[t.invoiceNumber,reportDay(t.date),t.customerName,t.salesRepName||'Not recorded',t.items.length,t.subtotal,t.tax,t.discountAmount,t.total,calcProfit(t),arrangementLabel(t),t.status||'Completed',t.wholesaleMeta?.billingMode||'Item prices',t.wholesaleMeta?.paperReference||'',t.wholesaleMeta?.paperDate||'']),moneyColumns:[5,6,7,8,9],summary:[{label:'Invoice value incl. tax (LKR, excluding full refunds)',value:totalRevenue},{label:'Estimated gross profit (LKR)',value:totalProfit},{label:'Refunded invoices',value:refundCount},{label:'Invoices in report',value:filteredTx.length}]};
    if(activeTab==='products')return {...base,title:'Product performance report',period:base.period+' | '+operationalNote+' Before invoice-wide discounts.',csvPreamble:[['Scope',operationalNote+' Before invoice-wide discounts.']],headers:['Product','U/M','Qty Sold','Base Qty','Line sales (LKR)','Estimated profit (LKR)'],rows:productSales.map(p=>[p.name,p.unit,p.qty,p.factor===null?'Unverified':p.qty*p.factor,p.revenue,p.profit]),moneyColumns:[4,5],summary:[{label:'Product / unit groups',value:productSales.length},{label:'Product revenue before invoice discounts (LKR)',value:productSales.reduce((s,p)=>s+p.revenue,0)}]};
    return {...base,title:'Expense report',headers:['Date','Description','Category','Amount (LKR)'],rows:filteredExpenses.map(e=>[reportDay(e.date),e.desc,e.category,e.amount]),moneyColumns:[3],summary:[{label:'Total expenses (LKR)',value:totalExpenses},{label:'Expense records',value:filteredExpenses.length}]};
  };

  const buildReport=():BusinessReport=>{
    const report=filteredReport();
    return {...report,csvPreamble:[['Period',fromDate+' to '+toDate],
      ['Customer filter',selectedCustomer?customerName||selectedCustomer:'All customers'],...(report.csvPreamble||[])]};
  };

  const setPreset = (days: number) => {
    setVisibleRows(20);
    setToDate(today);
    setFromDate(startOfPeriod(days));
  };

  return (
    <div className="space-y-3 min-w-0 max-w-full [overflow-wrap:anywhere]">
      <div className="ars-work-links"><TaskLink task="profit"/><TaskLink task="valuation"/><TaskLink task="history" details={{period:{from:fromDate,to:toDate,customerId:selectedCustomer}}}/><TaskLink task="reports"/></div>
      {/* Header */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3"><span className="text-sm font-semibold text-slate-900">Report filters · {branch}</span><button type="button" onClick={()=>{setCustomerId('');setPreset(30);}} className="text-xs text-slate-600 underline underline-offset-2">Reset filters</button></div>
        <div className="flex flex-wrap items-center gap-2">
          {[1, 7, 30, 90].map((d) => (
            <button key={d} onClick={() => setPreset(d)} className="text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition">
              {d===1?'Today':'Last '+d+' days'}
            </button>
          ))}
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 border border-slate-200 rounded-lg px-2 py-1.5 bg-white">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input aria-label="Report start date" type="date" value={fromDate} onChange={(e) => {setFromDate(e.target.value);setVisibleRows(20);}} className="text-xs text-slate-700 outline-none bg-transparent" />
            <span className="text-slate-400 text-xs">–</span>
            <input aria-label="Report end date" type="date" value={toDate} onChange={(e) => {setToDate(e.target.value);setVisibleRows(20);}} className="text-xs text-slate-700 outline-none bg-transparent" />
          </div>
          {activeTab!=='expenses'&&<label className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">Customer<select aria-label="Filter reports by customer" value={customerId} onChange={e=>{setCustomerId(e.target.value);setVisibleRows(20);}} className="min-w-0 max-w-[min(100%,240px)] rounded-lg border border-slate-300 bg-white px-2 py-2"><option value="">All customers</option>{customerOptions.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><span className="text-xs text-slate-600">Export current report and filters</span><ReportExportMenu report={buildReport} settings={taxConfig}/></div>
      </div>

      {selectedCustomer&&<p className="text-xs text-slate-600">Customer-filtered sales and collections. Branch-wide expenses and net profit are excluded because they are not allocated to individual customers.</p>}
      {financial&&<p role="note" className="text-xs text-slate-600">Recorded billing includes tax. Profit indicators exclude fully refunded invoices, do not deduct partial returns and may use catalogue estimates for missing historical costs. The operating estimate subtracts recorded manual expenses only; use Accounting reports for reconciled figures.</p>}
      {/* KPI summary row */}
      <button type="button" aria-expanded={summaryOpen} onClick={()=>setSummaryOpen(v=>!v)} className="text-xs font-semibold text-indigo-700">{summaryOpen?"Hide financial summary":"Show financial summary"}</button>
      <div className={summaryOpen?(selectedCustomer?"grid grid-cols-1 sm:grid-cols-3 gap-3":"grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3"):"hidden"}>
        {[
          { label: 'Recorded billing', value: `${currencySymbol}${totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-indigo-600', bg: 'bg-indigo-50' },
          { label: 'Estimated gross profit', value: `${totalProfit >= 0 ? '+' : ''}${currencySymbol}${totalProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: totalProfit >= 0 ? 'text-emerald-600' : 'text-rose-600', bg: 'bg-emerald-50' },
          { label: 'Total Expenses', value: `${currencySymbol}${totalExpenses.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-amber-600', bg: 'bg-amber-50' },
          { label: 'Operating estimate', value: `${netProfit >= 0 ? '+' : ''}${currencySymbol}${netProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600', bg: netProfit >= 0 ? 'bg-emerald-50' : 'bg-rose-50' },
          { label: 'Transactions', value: `${filteredTx.length} (${refundCount} refunded)`, color: 'text-slate-700', bg: 'bg-slate-50' },
        ].filter(kpi=>financial||['Recorded billing','Transactions'].includes(kpi.label)).filter(kpi=>!selectedCustomer||!['Total Expenses','Operating estimate'].includes(kpi.label)).map((kpi) => (
          <div key={kpi.label} className={`${kpi.bg} border border-slate-100 rounded-xl p-3`}>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{kpi.label}</p>
            <p className={`text-base font-bold ${kpi.color} mt-1 leading-tight`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-xs overflow-hidden">
        <div className="flex flex-wrap gap-1 border-b border-slate-100 p-2">
          {[
            { id: 'sales', label: 'Sales Transactions', icon: FileText },
            { id: 'products', label: 'Product Performance', icon: ShoppingBag },
            { id: 'expenses', label: 'Expenses', icon: TrendingUp },
            { id: 'collections', label: 'Customer payments', icon: Calendar },
          ].filter(tab=>financial||tab.id==='sales').map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => {setActiveTab(id as any);setVisibleRows(20);}}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition border-b-2 ${activeTab === id ? 'border-indigo-500 text-indigo-600 bg-indigo-50/40' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="max-h-[58dvh] overflow-auto overscroll-contain">
          {activeTab==='sales'&&<div className="flex flex-wrap gap-3 p-2 text-xs" aria-label="Invoice totals by pricing mode">
            {['retail','wholesale','dealer','Item prices'].map(mode=>{
              const sales=filteredTx.filter(t=>t.status!=='Refunded'&&(t.wholesaleMeta?.billingMode||'Item prices')===mode);
              return sales.length?<div key={mode} className="rounded-lg bg-slate-100 px-3 py-2">
                <span className="capitalize">{mode}</span> ({sales.length}) · <strong>Rs. {amount(sumMoney(sales.map(t=>t.total)))}</strong>
              </div>:null;
            })}
          </div>}
          {activeTab === 'sales' && (
            <table className="w-full min-w-[780px] text-sm text-left">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 uppercase tracking-wide text-xs">
                <tr>
                  <th className="px-3 py-2">Invoice</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2">Sales Representative</th>
                  <th className="px-3 py-2 text-right">Invoice total</th>
                  {financial&&<th className="px-3 py-2 text-right">Estimated profit</th>}
                  <th className="px-3 py-2">Payment</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {filteredTx.length === 0 && (
                  <tr><td colSpan={8} className="text-center py-10 text-slate-400">No transactions in selected range</td></tr>
                )}
                {filteredTx.slice(0,visibleRows).map((t) => {
                  const p = calcProfit(t);
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/50">
                      <td className="px-4 py-2.5 font-mono text-indigo-600 font-semibold"><button type="button" aria-label={`View invoice ${t.invoiceNumber}`} onClick={()=>{if(taxConfig.activeShopId&&t.shopId===taxConfig.activeShopId)setInvoiceSelection({id:t.id,shopId:taxConfig.activeShopId});}} className="rounded text-left underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-indigo-500">{t.invoiceNumber}</button></td>
                      <td className="px-4 py-2.5 text-slate-500">{reportDay(t.date)}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">{t.customerName}<div className="text-xs capitalize text-slate-500">{t.wholesaleMeta?.billingMode||'Item prices'}</div>{t.wholesaleMeta?.paperReference&&<small>Paper {t.wholesaleMeta.paperReference} · {t.wholesaleMeta.paperDate}</small>}</td>
                      <td className="px-4 py-2.5 text-slate-500">{t.salesRepName || 'Not recorded'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-900">Rs. {amount(t.total)}</td>
                      {financial&&<td className={`px-4 py-2.5 text-right tabular-nums font-semibold ${p >= 0 ? 'text-emerald-600' : 'text-rose-500'}`}>
                        {t.status === 'Refunded' ? '—' : `${p >= 0 ? '+' : ''}Rs. ${amount(p)}`}
                      </td>}
                      <td className="px-4 py-2.5">
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-mono bg-slate-100 text-slate-600">{arrangementLabel(t)}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-semibold ${t.status === 'Refunded' ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-700'}`}>
                          {t.status || 'Completed'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {activeTab === 'products' && (
            <section><p className="px-4 py-3 text-xs text-slate-600 bg-white border-b border-slate-100">Units come from saved invoices. Base quantities appear only when the original sale has a verified conversion. Line amounts and margins are before invoice-wide discounts and partial returns.</p><table className="w-full min-w-[780px] text-sm text-left">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 uppercase tracking-wide text-xs">
                <tr>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2 text-right">U/M</th><th className="px-3 py-2 text-right">Qty Sold</th><th className="px-3 py-2 text-right">Base Qty</th>
                  <th className="px-3 py-2 text-right">Revenue</th>
                  <th className="px-3 py-2 text-right">Profit</th>
                  <th className="px-3 py-2 text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {productSales.length === 0 && (
                  <tr><td colSpan={7} className="text-center py-10 text-slate-500">No sales in selected range</td></tr>
                )}
                {productSales.slice(0,visibleRows).map((p, i) => {
                  const margin = p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0;
                  return (
                    <tr key={i} className="hover:bg-slate-50/50">
                      <td className="px-4 py-2.5 font-medium text-slate-800">{p.name}</td>
                      <td className="px-4 py-2.5 text-right text-slate-700">{p.unit}</td><td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{p.qty}</td><td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{p.factor===null?<span className="text-xs text-slate-500" title="Original conversion not recorded">Unverified</span>:p.qty*p.factor}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-900">Rs. {amount(p.revenue)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums font-semibold ${p.profit >= 0 ? 'text-emerald-600' : 'text-rose-500'}`}>
                        {p.profit >= 0 ? '+' : ''}Rs. {amount(p.profit)}
                      </td>
                      <td className={`px-4 py-2.5 text-right tabular-nums ${margin >= 20 ? 'text-emerald-600' : margin >= 10 ? 'text-amber-600' : 'text-rose-500'}`}>
                        {margin.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></section>
          )}

          {activeTab==='collections'&&<section className="p-4">
            <p className="text-xs text-slate-600">By original receipt date. Refunds and applied advances are shown separately.</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 py-3 text-sm tabular-nums">
              <strong>{receiptState.loading?'Checking receipts…':'Retained receipts · Rs. '+amount(totals.received)}</strong>
              <span>Refunds · Rs. {amount(totals.refunded)}</span><span>Advances applied · Rs. {amount(totals.allocated)}</span>
            </div>
            {!!totals.reviewCount&&!receiptState.loading&&<p role="alert" className="mb-2 text-sm text-amber-900">{totals.reviewCount} excluded pending review. {receiptState.error||'Check these receipts against the financial account and cheque register.'}</p>}
            <div className="flex flex-wrap gap-2 mb-3">{collectionMethods.map(([method,amount])=><span key={method} className="rounded border px-3 py-2 text-xs">{method}: Rs. {Number(amount).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2})}</span>)}</div>
            <table className="w-full text-left text-xs"><thead><tr>{['Date','Receipt','Customer','Invoice','Method','Status','Recorded by','Original amount'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{collections.slice(0,visibleRows).map(p=><tr key={p.id} className="border-t">{[reportDay(p.date),p.id,p.customerName,p.receiptSnapshot?.invoiceNumber||p.invoiceId||'Account payment',p.paymentMethod,p.classification,p.createdBy||'Not recorded','Rs. '+amount(p.amount)].map((v,i)=><td key={i} className="p-2">{v}</td>)}</tr>)}</tbody></table>
            {!collections.length&&<p className="p-4 text-center text-slate-500">No collections in selected period.</p>}
          </section>}
          {activeTab === 'expenses' && (
            <div>
              <table className="w-full min-w-[780px] text-sm text-left">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 uppercase tracking-wide text-xs">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Description</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {filteredExpenses.length === 0 && (
                    <tr><td colSpan={4} className="text-center py-10 text-slate-400">No expenses in selected range</td></tr>
                  )}
                  {filteredExpenses.slice(0,visibleRows).map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50/50">
                      <td className="px-4 py-2.5 text-slate-500">{e.date}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">{e.desc}</td>
                      <td className="px-4 py-2.5">
                        <span className="px-2 py-0.5 rounded-full text-[9px] bg-amber-100 text-amber-700 font-semibold">{e.category}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-amber-600">Rs.{amount(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredExpenses.length > 0 && (
                <div className="flex justify-end px-3 py-2 border-t border-slate-100 bg-amber-50/50">
                  <span className="text-xs font-bold text-amber-700">Total: Rs. {amount(totalExpenses)}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {(() => {
          const count=activeTab==='sales'?filteredTx.length:activeTab==='products'?productSales.length:activeTab==='collections'?collections.length:filteredExpenses.length;
          return count>visibleRows ? (
            <div className="flex justify-center border-t border-slate-100 bg-white p-3">
              <button type="button" onClick={()=>setVisibleRows(countNow=>countNow+20)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Show 20 more records ({count-visibleRows} remaining)
              </button>
            </div>
          ):null;
        })()}

        {/* Payment method breakdown */}
        {activeTab === 'sales' && paymentMethodBreakdown.length > 0 && (
          <div className="border-t border-slate-100 px-3 py-2 bg-slate-50/50">
            <p className="text-[10px] font-semibold text-slate-500 uppercase mb-3">Invoice Payment Arrangement Breakdown</p>
            <div className="flex flex-wrap gap-3">
              {paymentMethodBreakdown.map(([method, total]) => (
                <div key={method} className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs">
                  <span className="font-semibold text-slate-700">{method}</span>
                  <span className="tabular-nums font-semibold text-indigo-600">Rs. {amount(total)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {selectedInvoice&&createPortal(
        <SidePanelFrame aria-label="Saved sales invoice details">
          <header className="shrink-0 flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 bg-white p-4">
            <div><p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Recorded invoice · Read only</p><h2 className="mt-1 text-xl font-bold text-slate-900">{selectedInvoice.invoiceNumber}</h2><p className="text-sm text-slate-600">{reportDay(selectedInvoice.date)} · {selectedInvoice.status||'Completed'}</p></div>
            <button type="button" onClick={()=>setInvoiceSelection(null)} className="rounded-lg border px-3 py-2 text-sm font-semibold"><ReturnLabel destination="reports"/></button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
            <dl className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">Customer</dt><dd className="font-semibold break-words">{selectedInvoice.customerName}</dd></div>
              <div><dt className="text-xs text-slate-500">Sales Representative</dt><dd className="font-semibold">{selectedInvoice.salesRepName||'Not recorded'}</dd></div>
              <div><dt className="text-xs text-slate-500">Original payment arrangement</dt><dd className="font-semibold">{selectedInvoice.paymentMethod}</dd></div>
              <div><dt className="text-xs text-slate-500">Recorded invoice total</dt><dd className="font-bold">Rs. {amount(selectedInvoice.total)}</dd></div>
            </dl>
            <section className="rounded-xl border bg-white p-3"><h3 className="mb-2 text-sm font-bold">Saved invoice items ({selectedInvoice.items.length} lines)</h3><div className="overflow-x-auto"><table className="w-full min-w-[580px] text-left text-sm"><thead className="bg-slate-100 text-xs text-slate-600"><tr><th className="p-2">Product / description</th><th className="p-2">U/M</th><th className="p-2 text-right">Qty</th><th className="p-2 text-right">Rate (LKR)</th><th className="p-2 text-right">Discount</th></tr></thead><tbody>{selectedInvoice.items.map((item,index)=><tr key={index} className="border-t"><td className="p-2"><strong>{item.productName}{item.variantName?' · '+item.variantName:''}</strong>{item.invoiceDescription&&<p className="text-xs text-slate-600">{item.invoiceDescription}</p>}</td><td className="p-2">{savedSaleUnit(item)||'Not recorded'}{item.sellingUnitId&&Number.isSafeInteger(item.baseUnitsPerSaleUnit)&&Number(item.baseUnitsPerSaleUnit)>0&&<p className="text-xs text-slate-500">{item.baseUnitsPerSaleUnit} base units / U/M</p>}</td><td className="p-2 text-right">{item.quantity}</td><td className="p-2 text-right">{amount(item.sellingPrice)}</td><td className="p-2 text-right">{Number(item.discount||0)}%{Number(item.discountAmount||0)>0?' + Rs. '+amount(Number(item.discountAmount)):''}</td></tr>)}</tbody></table></div></section>
            <dl className="space-y-2 rounded-xl border bg-white p-4 text-sm"><div className="flex justify-between"><dt>Saved subtotal</dt><dd>Rs. {amount(selectedInvoice.subtotal)}</dd></div><div className="flex justify-between"><dt>Saved invoice discount</dt><dd>Rs. {amount(selectedInvoice.discountAmount)}</dd></div><div className="flex justify-between"><dt>Saved tax</dt><dd>Rs. {amount(selectedInvoice.tax)}</dd></div><div className="flex justify-between border-t pt-2 font-bold"><dt>Recorded total</dt><dd>Rs. {amount(selectedInvoice.total)}</dd></div></dl>
            {selectedInvoice.status==='Refunded'&&<section aria-label="Recorded invoice refund" className="rounded-xl border border-slate-200 bg-white p-4 text-sm"><h3 className="font-bold">Refunded invoice</h3><p className="mt-1 text-xs text-slate-600">The original invoice is retained. Refund date: {selectedInvoice.refundedAt?reportDay(selectedInvoice.refundedAt):'Not recorded'}</p>{selectedInvoice.refundReason&&<p className="mt-1 break-words">Recorded reason: {selectedInvoice.refundReason}</p>}</section>}
            <section aria-label="Invoice-linked recorded collections" className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">Invoice-linked recorded collections ({invoicePayments.length})</h3><strong className="text-sm tabular-nums">Rs. {amount(invoicePaymentTotal)}</strong></div>
              <p className="mt-1 text-xs text-slate-600">Gross linked collections in loaded records across all dates. Excludes unallocated account payments; refunds and returns may require separate reconciliation. Not a net amount received or current receivable balance.</p>
              {invoicePayments.length?<div className="mt-3 max-h-[35dvh] overflow-auto"><table className="w-full min-w-[480px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs text-slate-600"><tr><th className="p-2">Date</th><th className="p-2">Receipt reference</th><th className="p-2">Method</th><th className="p-2 text-right">Amount (LKR)</th></tr></thead><tbody>{invoicePayments.map(p=><tr key={p.id} className="border-t"><td className="p-2 whitespace-nowrap">{reportDay(p.date)}</td><td className="p-2 break-all text-xs">{p.id}</td><td className="p-2">{p.paymentMethod}</td><td className="p-2 text-right tabular-nums">{amount(p.amount)}</td></tr>)}</tbody></table></div>:<p className="mt-3 text-xs text-slate-500">No linked collection records available in this view.</p>}
            </section>
            <p className="text-xs text-slate-600">These are the original recorded invoice values, not the current receivable balance. Use the customer account for subsequent collections and returns. This view does not issue, edit, refund or reprint an invoice. Use the POS saved-invoice workflow for audited invoice copies and PDFs.</p>
          </div>
          <footer className="shrink-0 flex flex-wrap justify-between items-center gap-2 border-t border-slate-200 bg-white p-3"><span className="text-xs text-slate-600">Original invoice total · <strong>Rs. {amount(selectedInvoice.total)}</strong></span><InvoiceCopyLink id={selectedInvoice.id}/><button type="button" onClick={()=>setInvoiceSelection(null)} className="rounded-lg bg-[#182a45] px-4 py-2 text-sm font-semibold text-white">Done</button></footer>
        </SidePanelFrame>,document.body)}

    </div>
  );
}
