import React,{type ReactNode} from 'react';

export function AccountingReportHeader({title,description,actions}:{title:string;description:string;actions?:ReactNode}){
 return <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
  <div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Accounting · Reports</p><h3 className="mt-1 text-lg font-bold text-slate-900">{title}</h3><p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">{description}</p></div>
  {actions&&<div className="flex flex-wrap items-center gap-2">{actions}</div>}
 </header>;
}

export function AccountingReportMetrics({items}:{items:{label:string;value:ReactNode}[]}){
 return <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{items.map(item=><div key={item.label} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3"><dt className="text-xs font-medium text-slate-600">{item.label}</dt><dd className="mt-1 break-words text-base font-semibold tabular-nums text-slate-900">{item.value}</dd></div>)}</dl>;
}

export const accountingReportToolbar='flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3';
export const accountingReportTable='overflow-x-auto rounded-xl border border-slate-200';
export const accountingReportTableHead='bg-slate-100 text-xs font-semibold text-slate-700';
