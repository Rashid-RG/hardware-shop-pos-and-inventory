import {useReceipts} from '../utils/useReceipts';
import {summarizeCollections} from '../utils/collectionHistory';
import {WorkflowContext} from './WorkflowLinks';
import {awaitingDelivery} from '../utils/workflowTasks';
import {FinderContext} from './ShopFinder';
import {rupees,type FindMode} from '../utils/shopFinder';
import {readCheckoutPaymentSummary} from '../utils/mixedCheckout';
import {FileSearch,Boxes,SlidersHorizontal,ClipboardCheck,Truck,ReceiptText,Timer,ChevronRight} from 'lucide-react';
import type {PurchaseOrder, Role} from '../types';
import { reportDay, lineRevenue, saleProfit } from '../utils/reporting';
import {dashboardStockMetrics} from '../utils/dashboardStock';
import {sumMoney} from '../utils/invoiceTotals';
import React,{useEffect,useState} from 'react';
import {
  TrendingUp,
  AlertTriangle,
  Package,
  DollarSign,
  Activity,
  Users,
  Backpack,
  ShoppingCart,
  Calendar,
  TrendingDown,
  Layers,
  ArrowRight, FileText, Wallet,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
  CartesianGrid,
} from 'recharts';
import { Product, SalesTransaction, Customer, Supplier, Employee, ActivityLog, CustomerCreditPayment } from '../types';

interface DashboardViewProps {
  authToken?:string;
  owner:string; role:Role; shop:string; orders:PurchaseOrder[];
  customerCreditPayments: CustomerCreditPayment[];
  products: Product[];
  transactions: SalesTransaction[];
  customers: Customer[];
  suppliers: Supplier[];
  employees: Employee[];
  activityLogs: ActivityLog[];
  taxConfig?: { taxRate: number; storeName: string; currency: string; invoicePrefix: string };
  allowedTabs: readonly string[];
  onNavigateToTab: (tab: string) => void;
}

const jobs=[
  {tab:'pos',label:'New Bill',detail:'Start or resume a bill',icon:ShoppingCart},
  {tab:'customers',label:'Receive Payment',detail:'Choose a customer',icon:Wallet,mode:'payment'},
  {tab:'customer-outstandings',label:'Customer Outstandings',detail:'Review balances',icon:Users},
  {tab:'reports',label:'Find Invoice',detail:'View or download',icon:FileSearch,mode:'invoices'},
  {tab:'inventory',label:'Check stock',detail:'Find an item',icon:Boxes,mode:'stock'},
  {tab:'shifts',label:'Cash shifts',detail:'Check your register',icon:Timer},
  {tab:'warehouse-receiving',label:'Receive goods',detail:'Check a delivery',icon:Truck},
  {tab:'products',label:'Products',detail:'Review the catalog',icon:Package},
  {tab:'purchases',label:'Purchase orders',detail:'Check orders',icon:ClipboardCheck},
  {tab:'quotations',label:'Quotations',detail:'Prepare a quote',icon:FileText},
  {tab:'outstandings',label:'Bills & Payments',detail:'Review unpaid bills',icon:ReceiptText},
  {tab:'my-collections',label:'My Collections',detail:'Review payments',icon:Wallet},
] satisfies {tab:string;label:string;detail:string;icon:typeof Wallet;mode?:FindMode}[];

export default function DashboardView(props:DashboardViewProps){
  const {shop,role,owner,onNavigateToTab,allowedTabs}=props;
  const canNavigate=(tab:string)=>allowedTabs.includes(tab);
  const available=jobs.filter(action=>canNavigate(action.tab));
  const find=React.useContext(FinderContext);
  const links=React.useContext(WorkflowContext);
  const key='ars:home:v1:'+JSON.stringify([owner,role,shop]);
  const [pins,setPins]=useState<string[]>(()=>{
    try{
      const saved:unknown=JSON.parse(localStorage.getItem(key)||'null');
      if(Array.isArray(saved)&&saved.length===4&&new Set(saved).size===4&&saved.every(id=>available.some(a=>a.tab===id)))return saved;
    }catch{/* Local preferences are optional. */}
    return available.slice(0,4).map(a=>a.tab);
  });
  const [editing,edit]=useState<string[]|null>(null);
  const [detail,show]=useState(false);
  const [clock,setClock]=useState(()=>new Date());
  useEffect(()=>{
    const tick=()=>setClock(new Date()),timer=setInterval(tick,30000);
    window.addEventListener('focus',tick);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',tick);};
  },[]);
  const today=reportDay(clock);
  const here=(item:{shopId?:string})=>!!shop&&item.shopId===shop;
  const products=props.products.filter(here),customers=props.customers.filter(here);
  const transactions=props.transactions.filter(here), payments=props.customerCreditPayments.filter(here);
  const sales=transactions.filter(t=>t.status!=='Refunded'&&reportDay(t.date)===today);
  const income=sumMoney(sales.map(t=>t.total));
  const credit=sumMoney(sales.filter(t=>t.paymentMethod==='Credit Account').map(t=>
    readCheckoutPaymentSummary(t.wholesaleMeta?.checkoutPaymentSummary,t.total)?.outstandingAtIssue??t.total));
  const {rows,loading}=useReceipts(canNavigate('accounting')?props.authToken:undefined,shop,props.transactions,props.customerCreditPayments);
  const daily=summarizeCollections(rows.filter(p=>reportDay(p.date)===today));
  const all=summarizeCollections(rows);
  const received=(v:typeof daily)=>loading?'Checking…':v.reviewCount?'Review '+v.reviewCount+' receipts':rupees(v.received);
  const owing=customers.filter(c=>c.id!=='cust-walkin'&&Number(c.creditBalance)>0);
  const low=products.filter(p=>p.quantity<=0||p.quantity<=p.reorderLevel);
  const orders=props.orders.filter(here).filter(awaitingDelivery);
  const [priority,setPriority]=useState<{shop:string;day:string;overdue:number;pending:number}>();
  const manager=canNavigate('accounting');
  useEffect(()=>{
    if(!manager||!props.authToken||!shop)return;
    const c=new AbortController();
    const load=async()=>{
      try{
        const get=async(url:string)=>{
          const r=await fetch(url,{signal:c.signal,headers:{Authorization:'Bearer '+props.authToken,'X-Shop-Id':shop},cache:'no-store'});
          if(!r.ok)throw Error();return r.json();
        };
        const [aging,cash]=await Promise.all([get('/api/receivable-aging'),get('/api/cash-handovers').catch(()=>null)]);
        if(!Array.isArray(aging.invoices)||c.signal.aborted||aging.asOf!==today)return;
        const overdue=new Set(aging.invoices.filter((b:any)=>b.bucket!=='Review'&&Number(b.overdue_days)>0).map((b:any)=>b.customer_id)).size;
        setPriority({shop,day:today,overdue,pending:cash?.handovers?.filter((r:any)=>r.status==='Pending').length||0});
      }catch{if(!c.signal.aborted)setPriority(undefined);}
    };
    void load();const timer=setInterval(load,60000);return()=>{c.abort();clearInterval(timer);};
  },[manager,props.authToken,shop,today]);
  const current=priority?.shop===shop&&priority.day===today?priority:undefined;
  const alerts=[
    {tab:'accounting',count:current?.pending||0,title:'Pending cash handovers',note:'Review representative transfers',icon:Wallet},
    {tab:'outstandings',count:!loading&&manager?all.reviewCount:0,title:'Receipts to review',note:'Check settlement and refund evidence',icon:ReceiptText},
    {tab:'customer-outstandings',overdue:true,count:current?.overdue||0,title:'Overdue accounts',note:'Open customers with overdue bills',icon:Wallet},
    {tab:'customer-outstandings',count:owing.length,title:'Customers with outstandings',note:rupees(sumMoney(owing.map(c=>c.creditBalance!)))+' due',icon:Wallet},
    {tab:'purchases',count:orders.length,title:'Orders awaiting delivery',note:orders.length===1?orders[0].poNumber+' · '+orders[0].supplierName:'Review open deliveries',icon:Truck},
    {tab:'inventory',count:low.length,title:'Low or out of stock',note:low.some(p=>p.quantity<=0)?low.filter(p=>p.quantity<=0).length+' out of stock':'At or below reorder level',icon:Boxes},
    {tab:'my-collections',count:owing.length,title:'Shop accounts owing',note:'Open my collections and assignments',icon:Wallet},
  ].filter(a=>canNavigate(a.tab)&&a.count);
  const recent=transactions.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,4);
  return <div className="ars-home space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2>Daily work</h2><p id="timestamp-tag" className="text-sm text-slate-600">{props.taxConfig?.storeName} · {new Intl.DateTimeFormat('en-LK',{timeZone:'Asia/Colombo',dateStyle:'full'}).format(clock)}</p></div>
      {available.length>4&&<button type="button" className="ars-outline" aria-expanded={!!editing} onClick={()=>edit(editing?null:pins)}><SlidersHorizontal size={15}/> Edit shortcuts</button>}
    </div>
    {editing&&<section className="ars-sheet p-4 space-y-3">
      <strong>Choose four shortcuts for this shop</strong>
      <div className="flex flex-wrap gap-2">{available.map(a=><button className="ars-outline" key={a.tab} aria-pressed={editing.includes(a.tab)}
        disabled={editing.length===4&&!editing.includes(a.tab)} onClick={()=>edit(editing.includes(a.tab)?editing.filter(t=>t!==a.tab):[...editing,a.tab])}>{a.label}</button>)}</div>
      <button className="ars-primary" disabled={editing.length!==4} onClick={()=>{setPins(editing);edit(null);try{localStorage.setItem(key,JSON.stringify(editing));}catch{/* session only */}}}>Save shortcuts ({editing.length}/4)</button>
      <button className="ml-3 underline text-sm" onClick={()=>edit(null)}>Cancel</button>
    </section>}
    <section aria-label="Daily work shortcuts" className="ars-jobs">{pins.map(tab=>{
      const action=available.find(item=>item.tab===tab);
      if(!action)return null;
      const {icon:Icon,label,detail,mode}=action;
      return <button type="button" key={tab} onClick={()=>mode&&find?find(mode):onNavigateToTab(tab)}>
        <Icon size={22}/><strong>{label}</strong><small>{detail}</small><ChevronRight size={16}/>
      </button>;
    })}</section>
    <div className="ars-home-pair">
      <section className="ars-sheet"><h3>Needs attention</h3>
        {alerts.map(({tab,title,note,count,icon:Icon,overdue})=><button key={title} className="ars-alert" onClick={()=>{
          if(tab==='inventory'&&find)find('low');
          else if(tab==='purchases'&&links)links.open('deliveries',orders.length===1?orders[0].id:undefined);
          else if(tab==='customer-outstandings'&&links)links.open('balances',undefined,{overdue});
          else if(tab==='accounting'&&links)links.open('handover',undefined,{pendingOnly:true});
          else if(tab==='outstandings'&&links)links.open('history',undefined,{reviewOnly:true,period:{customerId:'',from:'',to:''}});
          else if(tab==='my-collections')onNavigateToTab(tab);
          else onNavigateToTab(tab);
        }}><Icon size={19}/><span className="flex-1"><strong>{title}</strong><small>{note}</small></span><b>{count}</b><ChevronRight size={16}/></button>)}
        {!alerts.length&&<p className="p-4 text-sm text-slate-600">No outstanding tasks in this view.</p>}
      </section>
      <section className="ars-sheet"><h3>{canNavigate('reports')?'Today':'Stock overview'}</h3>
        {(canNavigate('reports')?[
          ['Invoice sales',rupees(income)],...(canNavigate('accounting')?[["Retained receipts",received(daily)],...(daily.allocated?[["Advances applied",rupees(daily.allocated)]]:[]),...(daily.refunded?[["Refunded from receipts",rupees(daily.refunded)]]:[])]:[]),['Credit given today',rupees(credit)]
        ]:[['Products',products.length],['Out of stock',products.filter(p=>p.quantity<=0).length],['Awaiting delivery',orders.length]]).map(([name,value])=>
          <div key={name} className="ars-amount"><span>{name}</span><strong>{value}</strong></div>)}
        {canNavigate('reports')&&<p className="px-4 pb-3 text-xs text-slate-600">Sales exclude refunded invoices. Partial returns are not deducted.</p>}
      </section>
    </div>
    {canNavigate('reports')&&<section className="ars-sheet">
      <h3>Recent invoices <button onClick={()=>onNavigateToTab('reports')} className="text-xs font-semibold underline">View reports</button></h3>
      {recent.map(tx=><button key={tx.id} className="ars-recent" onClick={()=>find?.('invoices',tx.id)}>
        <strong>{tx.invoiceNumber}</strong><span>{tx.customerName||'Walk-in'}</span><small>{tx.status==='Refunded'?'Refunded':reportDay(tx.date)}</small><b>{rupees(tx.total)}</b><ChevronRight size={16}/></button>)}
      {!recent.length&&<p className="p-4 text-sm text-slate-600">Saved invoices will appear here.</p>}
    </section>}
    {canNavigate('accounting')&&<>
      <button className="ars-outline" aria-expanded={detail} onClick={()=>show(!detail)}><TrendingUp size={16}/>{detail?'Hide':'Show'} business overview</button>
      {detail&&<BusinessOverview {...props} todayReceipts={received(daily)} allReceipts={received(all)} products={products} customers={customers} transactions={transactions} customerCreditPayments={payments} clock={clock}/>}
    </>}
  </div>;
}

function BusinessOverview({todayReceipts,allReceipts,customerCreditPayments,products,transactions,customers,suppliers,employees,activityLogs,
  taxConfig,allowedTabs,onNavigateToTab,clock}:DashboardViewProps&{clock:Date;todayReceipts:string;allReceipts:string}){
  const canNavigate=(tab:string)=>allowedTabs.includes(tab);
  const currencySymbol='Rs.';
  // Metric Calculations
  const completedSales = transactions.filter(t => t.status !== 'Refunded');
  const totalRevenue = sumMoney(completedSales.map(t=>t.total));

  // Compute the current Sri Lanka business date rather than a demo date.
  const todayStr = reportDay(clock);
  const todayTransactions = completedSales.filter(t => reportDay(t.date) === todayStr);
  const todayRevenue = sumMoney(todayTransactions.map(t=>t.total));

  const {inventoryValue,potentialProfit:stockPotentialProfit}=dashboardStockMetrics(products);
  const lowStockCount = products.filter((p) => p.quantity <= 0 || p.quantity <= p.reorderLevel).length;
  const outOfStockCount = products.filter(p => p.quantity <= 0).length;

  // Profit calculations
  // Gross profit per transaction = sum of (sellingPrice * qty * (1 - disc/100)) - cost per item
  const productCostMap = new Map(products.map((p) => [p.id, p.costPrice]));
  const grossProfit = sumMoney(completedSales.map(tx=>saleProfit(tx,productCostMap)));
  const todayProfit = sumMoney(todayTransactions.map(tx=>saleProfit(tx,productCostMap)));


  // Pie chart mapping - Category sales distribution
  const salesByCategoryRecord: Record<string, number> = {};
  completedSales.forEach((t) => {
    t.items.forEach((item) => {
      // Find category from catalog matching product
      const product = products.find((p) => p.id === item.productId);
      const cat = product ? product.category : 'General Hardware';
      const itemRev = lineRevenue(item,t.wholesaleMeta?.lineMathVersion);
      salesByCategoryRecord[cat] = sumMoney([salesByCategoryRecord[cat] || 0,itemRev]);
    });
  });

  const COLORS = ['#6366f1', '#60a5fa', '#10b981', '#f59e0b', '#8b5cf6', '#64748b'];
  const categoryData = Object.entries(salesByCategoryRecord).map(([name, value]) => ({
    name,
    value,
  }));

  // Trend line mapping - past 14 days
  const dateRecord: Record<string, { revenue: number; profit: number }> = {};
  for (let i = 13; i >= 0; i--) {
    const dateStr = reportDay(new Date(Date.now() - i * 86400000));
    dateRecord[dateStr] = { revenue: 0, profit: 0 };
  }
  completedSales.forEach((t) => {
    const dateStr = reportDay(t.date);
    if (dateRecord[dateStr] !== undefined) {
      dateRecord[dateStr].revenue = sumMoney([dateRecord[dateStr].revenue,t.total]);
      dateRecord[dateStr].profit = sumMoney([dateRecord[dateStr].profit,saleProfit(t,productCostMap)]);
    }
  });

  const salesTrendData = Object.entries(dateRecord).map(([date, vals]) => {
    const day = new Date(date).toLocaleDateString('en-US', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short' });
    return {
      name: day,
      Revenue: Math.round(vals.revenue * 100) / 100,
      Profit: Math.round(vals.profit * 100) / 100,
    };
  });

  // Recent transactions
  const recentTransactions = [...transactions].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);

  // Low stock listing
  const criticalLowStock = products.filter(p => p.quantity <= 0 || p.quantity <= p.reorderLevel)
    .sort((a,b) => Number(b.quantity <= 0) - Number(a.quantity <= 0) || (b.reorderLevel-b.quantity)-(a.reorderLevel-a.quantity) || a.name.localeCompare(b.name)).slice(0, 4);

  return (
    <div className="space-y-3 motion-safe:animate-fade-in">
      <section className="grid grid-cols-1 gap-2 sm:grid-cols-3" aria-label="Customer collections">
        {[
          ['Today’s retained receipts',todayReceipts,'By original receipt date'],
          ['All retained receipts',allReceipts,'Excludes refunds and advance allocations'],
          ['Customers owe',customers.reduce((s,c)=>s+Number(c.creditBalance||0),0),'Across all customer accounts']
        ].map(([label,value,description])=><div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs font-semibold text-slate-600">{label}</p><p className="mt-1 text-xl font-bold">{typeof value==='number'?rupees(value):value}</p><p className="mt-1 text-xs text-slate-500">{description}</p></div>)}
      </section>
      <p className="text-xs text-slate-600">Billing and profit indicators are operational estimates, not accounting statements. Partial returns are not deducted; missing historical costs may use catalogue estimates. Use Accounting reports for reconciled information.</p>
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-2">
        {/* Total Revenue */}
        <div id="kpi-total-revenue" className="min-w-0 bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm hover:shadow-md transition-shadow flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Recorded billing</p>
            <h3 className="text-lg xl:text-xl font-bold font-sans text-slate-950 mt-1 break-words leading-tight">
              {currencySymbol}{totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h3>
            <p className="text-[10px] text-emerald-600 mt-1 flex items-center gap-1 font-mono">
              <span className="font-bold">Includes tax; excludes fully refunded invoices</span>
            </p>
          </div>
          <div className="shrink-0 p-2 bg-indigo-50 rounded-lg text-indigo-500">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        {/* Today's Sales */}
        <div id="kpi-today-revenue" className="min-w-0 bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm hover:shadow-md transition-shadow flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Today's Billing</p>
            <h3 className="text-lg xl:text-xl font-bold font-sans text-slate-950 mt-1 break-words leading-tight">
              {currencySymbol}{todayRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h3>
            <p className="text-[10px] text-slate-500 mt-1 font-mono">
              {todayTransactions.length} receipts today
            </p>
          </div>
          <div className="shrink-0 p-2 bg-blue-50 rounded-lg text-blue-500">
            <ShoppingCart className="w-5 h-5" />
          </div>
        </div>

        {/* Gross Profit (all sales) */}
        <div id="kpi-gross-profit" className="min-w-0 bg-white p-3 rounded-xl border border-emerald-100 shadow-2xs flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Estimated gross profit</p><span className="text-xs text-slate-600">Before partial returns</span>
            <h3 className={`text-lg xl:text-xl font-bold font-sans mt-1 break-words leading-tight ${grossProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
              {grossProfit >= 0 ? '+' : '-'}{currencySymbol}{Math.abs(grossProfit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h3>
            <p className="text-[10px] text-slate-500 mt-1 font-mono">
              Today: {todayProfit >= 0 ? '+' : '-'}{currencySymbol}{Math.abs(todayProfit).toFixed(2)}
            </p>
          </div>
          <div className="shrink-0 p-2 bg-emerald-50 rounded-lg text-emerald-500">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        {/* Stock Potential Profit */}
        <div id="kpi-stock-profit" className="min-w-0 bg-white p-3 rounded-xl border border-indigo-100 shadow-2xs flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Stock Potential</p>
            <h3 className="text-lg xl:text-xl font-bold font-sans text-indigo-600 mt-1 break-words leading-tight">
              {stockPotentialProfit===null?'Review prices':currencySymbol+stockPotentialProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h3>
            <p className="text-[10px] text-slate-500 mt-1 font-mono">
              At current base-unit or variant rates
            </p>
          </div>
          <div className="shrink-0 p-2 bg-indigo-50 rounded-lg text-indigo-500">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        {/* Inventory capital value */}
        <div id="kpi-inventory-value" className="min-w-0 bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm hover:shadow-md transition-shadow flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Stock cost estimate</p>
            <h3 className="text-lg xl:text-xl font-bold font-sans text-slate-950 mt-1 break-words leading-tight">
              {inventoryValue===null?'Review costs':currencySymbol+inventoryValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h3>
            <p className="text-[10px] text-slate-500 mt-1 font-mono">
              {products.length} items in catalog
            </p>
          </div>
          <div className="shrink-0 p-2 bg-emerald-50 rounded-lg text-emerald-500">
            <Package className="w-5 h-5" />
          </div>
        </div>

        {/* Low Stock Alerts */}
        <div
          id="kpi-low-stock"
          className={`min-w-0 p-3 rounded-xl border shadow-2xs flex items-start justify-between gap-3 ${
            lowStockCount > 0
              ? 'bg-rose-50/60 border-rose-100 text-rose-950 hover:bg-rose-50'
              : 'bg-white border-slate-100 text-slate-950'
          }`}
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Stock alerts</p>
            <h3 className={`text-lg xl:text-xl font-bold font-sans mt-1 break-words leading-tight ${lowStockCount > 0 ? 'text-rose-600' : 'text-slate-950'}`}>
              {lowStockCount} Items
            </h3>
            <p className="text-[10px] mt-1 font-mono text-slate-500">
              {outOfStockCount} out of stock · {lowStockCount-outOfStockCount} low
            </p>
          </div>
          <div className={`shrink-0 p-2 rounded-lg ${lowStockCount > 0 ? 'bg-rose-100 text-rose-500' : 'bg-slate-100 text-slate-400'}`}>
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Critical Alert Warning Bar */}
      {lowStockCount > 0 && (
        <div id="critical-stock-alert-bar" className="bg-amber-50 border border-amber-200 p-4 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold text-slate-900 text-sm">Stock requires attention</p>
              <p className="text-xs text-slate-600 mt-0.5">
                {outOfStockCount} out of stock and {lowStockCount-outOfStockCount} at or below their reorder threshold. Review availability before preparing purchase orders.
              </p>
            </div>
          </div>
          {canNavigate('inventory')&&<button type="button"
            onClick={() => onNavigateToTab('inventory')}
            className="text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-500 px-4 py-2 rounded-lg transition"
          >
            Review inventory
          </button>}
        </div>
      )}

      {/* Recharts visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Trend Area Chart */}
        <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h4 className="font-medium text-slate-900 text-sm">Sales trend</h4>
              <p className="text-[11px] text-slate-400">Invoice totals incl. tax; profit estimates before partial returns</p>
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-1 font-sans">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
              <span>Fortnightly Data</span>
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={salesTrendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="colorProfit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={10} tickLine={false} axisLine={false} />
                <YAxis stroke="#94a3b8" fontSize={10} tickLine={false} axisLine={false} />
                <Tooltip formatter={(value, name) => [`${currencySymbol}${value}`, name]} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area type="monotone" dataKey="Revenue" name="Invoice value" stroke="#6366f1" strokeWidth={2} fillOpacity={1} fill="url(#colorRevenue)" />
                <Area type="monotone" dataKey="Profit" name="Estimated profit before partial returns" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorProfit)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Pie Chart Department Distribution */}
        <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm flex flex-col justify-between">
          <div>
            <h4 className="font-medium text-slate-900 text-sm">Department Sales Breakdown</h4>
            <p className="text-[11px] text-slate-400">Line sales value before invoice-wide discounts and partial returns.</p>
          </div>
          <div className="h-40 my-2 flex items-center justify-center">
            {categoryData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categoryData}
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={65}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {categoryData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => [`${currencySymbol}${value}`, 'Contribution']} contentStyle={{ fontSize: 10 }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-slate-400 text-xs text-center border border-dashed border-slate-200 p-6 rounded">No current transactions</div>
            )}
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {categoryData.map((data, index) => {
              const totalVal = categoryData.reduce((acc, c) => acc + c.value, 0) || 1;
              const pct = ((data.value / totalVal) * 100).toFixed(0);
              return (
                <div key={data.name} className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: COLORS[index % COLORS.length] }}></span>
                    <span className="text-slate-600 truncate max-w-32">{data.name}</span>
                  </div>
                  <span className="font-mono font-medium text-slate-800">{currencySymbol}{data.value} ({pct}%)</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Lower Details Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Recent Checkout Invoice Feed */}
        <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm lg:col-span-2 space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-medium text-slate-900 text-sm">Recent Invoices</h4>
              <p className="text-[11px] text-slate-400">Latest recorded invoices.</p>
            </div>
            {canNavigate('pos')&&<button type="button"
              onClick={() => onNavigateToTab('pos')}
              className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded transition"
            >
              Open billing
            </button>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-medium">
                  <th className="pb-2">Invoice #</th>
                  <th className="pb-2">Customer</th>
                  <th className="pb-2">Date</th>
                  <th className="pb-2 text-right">Invoice total</th>
                  <th className="pb-2 text-right">Estimated profit <small className="block">Before partial returns</small></th>
                  <th className="pb-2 text-right">Payment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {recentTransactions.map((tx) => {
                  const txProfit = tx.status !== 'Refunded'
                    ? saleProfit(tx, productCostMap)
                    : null;
                  return (
                  <tr key={tx.id} className="hover:bg-slate-50/50">
                    <td className="py-1.5 font-mono text-indigo-600 font-semibold">{tx.invoiceNumber}{tx.status === 'Refunded' && <span className="block text-[10px] font-sans font-semibold text-rose-700">Refunded</span>}</td>
                    <td className="py-1.5 font-medium text-slate-800">{tx.customerName}</td>
                    <td className="py-1.5 text-slate-500">
                      {new Date(tx.date).toLocaleDateString('en-US', { timeZone: 'Asia/Colombo', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-1.5 text-right font-mono font-bold text-slate-900">{currencySymbol}{tx.total}</td>
                    <td className={`py-1.5 text-right font-mono font-bold ${txProfit != null && txProfit >= 0 ? 'text-emerald-600' : 'text-rose-500'}`}>
                      {txProfit == null
                        ? <span className="text-slate-400">—</span>
                        : <>{txProfit >= 0 ? '+' : '-'}{currencySymbol}{Math.abs(txProfit).toFixed(2)}</>
                      }
                    </td>
                    <td className="py-1.5 text-right">
                      <span className="inline-block px-2 py-0.5 rounded-full text-[9px] font-mono bg-slate-100 text-slate-600 border border-slate-200">
                        {tx.paymentMethod}
                      </span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Low Stock Watchlist */}
        <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm space-y-2">
          <div>
            <h4 className="font-medium text-slate-900 text-sm">Critical Inventory Alerts</h4>
            <p className="text-[11px] text-slate-400">Items immediately requiring restock.</p>
          </div>
          <div className="space-y-3">
            {criticalLowStock.length > 0 ? (
              criticalLowStock.map((p) => (
                <div key={p.id} className="flex items-center justify-between p-2 rounded-lg hover:bg-rose-50/20 border border-transparent hover:border-rose-100 transition">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate" title={p.name}>{p.name}</p>
                    <p className="text-[9px] font-mono text-slate-400">{p.sku} | Level: {p.reorderLevel}</p>
                  </div>
                  <div className="text-right ml-2">
                    <span className="inline-block px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-rose-100 text-rose-700">
                      {p.quantity <= 0 ? 'Out of stock' : `Qty: ${p.quantity} ${p.sharedStockUnits?.baseUnit || ''}`}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-slate-400 text-xs text-center border border-dashed border-slate-200 p-8 rounded">No products at or below the configured stock threshold.</p>
            )}
          </div>
          {canNavigate('purchases')&&<button type="button"
            onClick={() => onNavigateToTab('purchases')}
            className="w-full text-center block text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-50 border border-slate-200 rounded-lg py-2 transition"
          >
            Open purchasing
          </button>}
        </div>
      </div>

      {/* Business Employee Performance & Activity Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Activity Logs */}
        <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm space-y-2">
          <div>
            <h4 className="font-medium text-slate-900 text-sm">Active Audit Feed</h4>
            <p className="text-[11px] text-slate-400">Chronological system operations timeline.</p>
          </div>
          <div className="space-y-3.5 max-h-48 overflow-y-auto pr-1">
            {activityLogs.map((log) => (
              <div key={log.id} className="flex gap-3 text-xs leading-none">
                <div className="p-1.5 bg-slate-100 rounded-lg h-7 w-7 flex items-center justify-center shrink-0">
                  <Activity className="w-3.5 h-3.5 text-slate-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-slate-800 truncate">{log.user}</p>
                    <span className="text-[9px] font-mono text-slate-400">{new Date(log.date).toLocaleDateString('en-US', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                  <p className="text-[10px] font-mono text-amber-600 font-bold mt-0.5 uppercase tracking-wide">{log.action}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{log.details}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Staff Shift tracker */}
        <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-medium text-slate-900 text-sm">Staff Attendance & Scorecard</h4>
              <p className="text-[11px] text-slate-400">Daily attendance and efficiency metrics.</p>
            </div>
            {canNavigate('staff')&&<button type="button"
              onClick={() => onNavigateToTab('staff')}
              className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 font-sans transition"
            >
              Manage staff
            </button>}
          </div>
          <div className="space-y-3 max-h-48 overflow-y-auto">
            {employees.map((emp) => (
              <div key={emp.id} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className={`w-2.5 h-2.5 rounded-full ${emp.attendanceStatus === 'Present' ? 'bg-emerald-500' : emp.attendanceStatus === 'On Leave' ? 'bg-amber-400' : 'bg-slate-300'}`}></div>
                  <div>
                    <p className="text-[11px] font-semibold text-slate-900">{emp.name}</p>
                    <p className="text-[9px] font-mono text-slate-400">{emp.role}</p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-mono font-medium block text-slate-700">Efficiency</span>
                  <div className="w-20 bg-slate-200 h-1 rounded overflow-hidden mt-1">
                    <div
                      className="h-1"
                      style={{
                        width: `${emp.performanceScore}%`,
                        background: 'linear-gradient(to right, #6366f1, #8b5cf6)',
                      }}
                    ></div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
