import {useListState} from './WorkflowLinks';
import {AccountingReportHeader,AccountingReportMetrics,accountingReportToolbar,accountingReportTable,accountingReportTableHead} from './AccountingReportLayout';
import React,{useEffect,useState} from 'react';
import {reportDay} from '../utils/reporting';
import {ReportExportMenu} from './ReportExportMenu';
import type {StoreSettings} from '../types';
import type {BusinessReport,ReportCell} from '../utils/businessReport';
type Profit={breakdown?:{mode:string;sales:number;cost:number}[];fromDate:string;toDate:string;sales:number;refunds:number;partialReturns:number;partialReturnCost:number;returnReviewCount:number;netSales:number;knownCost:number;expenses:number;capitalizedImportExpenses:number;missing:number;affected:number;undatedRefunds:number;complete:boolean;grossProfit:number|null;operatingEstimate:number|null};
export default function FinancialProfitPanel({authToken,shopId,settings,correctionRevision=0}:{authToken:string;shopId:string;settings:StoreSettings;correctionRevision?:number}){
 const today=reportDay(new Date()),[from,setFrom]=useListState<string>('FinancialProfitPanel/from',today.slice(0,7)+'-01'),[to,setTo]=useListState<string>('FinancialProfitPanel/to',today),[loaded,setLoaded]=useState<{scope:string;data:Profit}|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const valid=!!from&&!!to&&from<=to&&to<=today;
 const scope=JSON.stringify([authToken,shopId,from,to,revision,correctionRevision]);
 const data=valid&&loaded?.scope===scope?loaded.data:null;
 useEffect(()=>{setLoaded(null);setError('');if(!valid)return;const controller=new AbortController();
 fetch('/api/financial-profit-report?'+new URLSearchParams({fromDate:from,toDate:to}),{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},cache:'no-store',signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d?.error||'Profit report unavailable.');
   if(typeof d?.complete!=='boolean'||![d.sales,d.refunds,d.netSales,d.knownCost,d.expenses,d.missing,d.affected,d.undatedRefunds,d.partialReturns,d.partialReturnCost,d.returnReviewCount].every(Number.isFinite))
     throw Error('Incomplete profit report. Refresh before using these figures.');
   if(!controller.signal.aborted)setLoaded({scope,data:d});}).catch(e=>{if(!controller.signal.aborted)setError(e.message);});return()=>controller.abort();
 },[authToken,shopId,from,to,revision,valid,scope]);
 const money=(n:number)=>'Rs. '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const unavailable='Unavailable — review historical records';
 const lines:{label:string;value:ReportCell}[]=data?[{label:'Sales excluding tax',value:data.sales},{label:'Full invoice refunds excluding tax',value:-data.refunds},{label:'Posted partial sales returns excluding tax',value:-data.partialReturns},{label:'Net sales',value:data.returnReviewCount||data.undatedRefunds?unavailable:data.netSales},{label:'Returned inventory cost (included in net cost below)',value:data.partialReturnCost},{label:'Cost of goods sold',value:data.complete?-data.knownCost:unavailable},{label:'Gross profit',value:data.grossProfit??unavailable},{label:'Capitalized import payments (disclosure only)',value:data.capitalizedImportExpenses},{label:'Operating expenses excluding reconciled import charges',value:-data.expenses},{label:'Estimated operating profit',value:data.operatingEstimate??unavailable}]:[];
 const quality=data?('Missing / zero cost line events: '+data.missing+'; affected invoice events: '+data.affected+'; undated historical refunds: '+data.undatedRefunds+'; partial returns requiring reconciliation: '+data.returnReviewCount):'';
 const caveat='Management estimate only; excludes unrecorded accruals, depreciation, financing and tax expense. Landed-cost accuracy depends on original invoice cost snapshots.';
 const groups=data?.complete?(data.breakdown||[]).map(({mode,sales,cost})=>{
  const profit=Math.round((sales-cost)*100)/100;
  return [mode,sales,cost,profit,sales>0?(100*profit/sales).toFixed(2)+'%':'—'];
 }):[];
 const columns=['Billing prices','Net sales (LKR)','Cost (LKR)','Gross profit (LKR)','Margin'];
 function report():BusinessReport{
  if(!data)throw Error('Load report first.');
  return {title:'Historical management profit and loss',filename:'ars-profit-loss-'+from+'-'+to,period:from+' to '+to+' | '+(data.complete?'Recorded cost snapshots available':'INCOMPLETE HISTORICAL COSTS OR REFUNDS')+' | '+caveat,headers:['Metric','Value (LKR)'],moneyColumns:[1],rows:[...lines.map(l=>[l.label,l.value]),['Data quality',quality],['Scope',caveat]],summary:[{label:'Net sales',value:data.returnReviewCount||data.undatedRefunds?unavailable:data.netSales},{label:'Gross profit',value:data.grossProfit??unavailable},{label:'Estimated operating profit',value:data.operatingEstimate??unavailable}],csvPreamble:[['Period',from+' to '+to],['Data quality',quality],['Scope',caveat]]};
 }
 return <section className="rounded-xl border bg-white p-4 space-y-4"><AccountingReportHeader title="Profit & loss — management estimate" description={(settings.shopProfiles?.find(s=>s.id===shopId)?.name||settings.storeName||shopId)+' · '+caveat}/><div className={accountingReportToolbar}><label className="text-sm">From<input type="date" max={to} value={from} onChange={e=>setFrom(e.target.value)} className="block border rounded p-2"/></label><label className="text-sm">To<input type="date" min={from} max={today} value={to} onChange={e=>setTo(e.target.value)} className="block border rounded p-2"/></label><button type="button" disabled={!valid} onClick={()=>setRevision(n=>n+1)} className="border rounded p-2">Refresh</button></div>{error&&<p role="alert" className="text-red-700">{error}</p>}{!data&&!error&&<p className="text-sm text-slate-500">{valid?'Loading profit report…':'Select a valid period.'}</p>}{data&&<>{!data.complete&&<div role="alert" className="bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-900"><strong>Historical records require review</strong><p>{quality}</p><p>Profit is withheld until historical costs and refund/return records reconcile. Net sales are also withheld if refund or partial-return history is incomplete.</p></div>}<AccountingReportMetrics items={lines.filter(l=>["Net sales","Gross profit","Estimated operating profit"].includes(l.label)).map(l=>({label:l.label,value:typeof l.value==="number"?money(l.value):String(l.value)}))}/><div className={accountingReportTable}><table className="w-full text-sm"><thead className={accountingReportTableHead}><tr><th scope="col" className="text-left p-3">Metric</th><th scope="col" className="text-right p-3">Amount (LKR)</th></tr></thead><tbody>{lines.map(l=><tr key={l.label} className={"border-t "+(["Net sales","Gross profit","Estimated operating profit"].includes(l.label)?"bg-slate-50 font-semibold":"")}><th scope="row" className="text-left p-3 font-medium">{l.label}</th><td className="p-3 text-right tabular-nums">{typeof l.value==='number'?money(l.value):l.value}</td></tr>)}</tbody></table></div>{data.complete&&data.netSales>0&&<p className="text-sm">Gross margin: {(100*(data.grossProfit??0)/data.netSales).toFixed(2)}% · Estimated operating margin: {(100*(data.operatingEstimate??0)/data.netSales).toFixed(2)}%</p>}<ReportExportMenu settings={{...settings,activeShopId:shopId}} report={report}/>
  {!!groups.length&&<section className="space-y-3 border-t pt-4">
    <h3 className="font-semibold text-slate-900">Profit by billing price</h3>
    <p className="text-xs text-slate-600">Returns reduce the original billing category on the return date. Item prices include older invoices without a recorded category. Expenses are shown above for the whole shop.</p>
    <div className={accountingReportTable}><table className="w-full text-sm text-right">
      <thead className={accountingReportTableHead}><tr>{columns.map(c=><th key={c} className="first:text-left p-3">{c}</th>)}</tr></thead>
      <tbody>{groups.map(row=><tr key={row[0]} className="border-t tabular-nums">{row.map((v,i)=><td className="first:text-left p-3" key={i}>{typeof v==='number'?money(v):v}</td>)}</tr>)}</tbody>
    </table></div>
    <ReportExportMenu settings={{...settings,activeShopId:shopId}} report={()=>({title:'Profit by billing price',filename:'ars-billing-profit-'+from+'-'+to,period:from+' to '+to+' | '+caveat,headers:columns,rows:groups,moneyColumns:[1,2,3]})}/>
  </section>}
 </>}</section>;
}
