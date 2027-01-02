import React from 'react';
import {Check, Pencil} from 'lucide-react';
import {priceWarnings} from '../utils/productPricing';
import {unitCount,boxWarnings} from '../utils/productPacks';
import type {PriceRow} from './SellingPriceTable';

export type ProductStep='info'|'stock'|'prices'|'review';
export const quickSteps:ProductStep[]=['info','prices'];
export const packSteps:ProductStep[]=['info','stock','prices','review'];
const money=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

export function ProductProgress({step,steps,variants,go,disabled}:{
  step:ProductStep;steps:ProductStep[];variants:boolean;go:(s:ProductStep)=>void;disabled:boolean
}) {
  const titles={info:'Product',stock:variants?'Variants':'Units & stock',prices:steps.length===2?'Prices & review':'Prices',review:'Review'};
  const current=steps.indexOf(step);
  return <nav aria-label="Add product progress" className="ars-product-progress shrink-0 border-b bg-white px-3 py-2">
    {steps.map((key,index)=>{
      const done=index<current;
      return <button type="button" key={key} aria-current={step===key?'step':undefined}
        disabled={disabled||!done} onClick={()=>go(key)}
        className={'flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-xs font-semibold sm:text-sm '+
          (step===key?'bg-[#182a45] text-white':done?'text-teal-900 bg-teal-50 hover:bg-teal-100':'text-slate-600')}>
        <span className="grid size-5 shrink-0 place-items-center rounded-full border text-xs">{done?<Check className="size-3.5" aria-label="Completed"/>:index+1}</span>
        {titles[key]}
      </button>;
    })}
  </nav>;
}

export function ProductReview({name,category,sku,rows,quantities,units,stock,go,currency,compact}:{
  name:string;category:string;sku:string;rows:PriceRow[];quantities:number[];units:string[];
  stock:string;go:(s:ProductStep)=>void;currency:string;compact:boolean
}) {
  const dealer=rows.some(row=>Number(row.prices[2])>0);
  const value=rows.reduce((sum,row,i)=>sum+Math.round((row.cost??0)*100)*quantities[i],0)/100;
  const edit=(step:ProductStep,label:string)=><button type="button" onClick={()=>go(step)}
    className="inline-flex items-center gap-1 rounded-lg border bg-white px-2.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50">
    <Pencil aria-hidden="true" className="size-3.5"/>{label}</button>;
  return <section aria-label="Product review" className="ars-review-panel col-span-full space-y-2 text-sm text-slate-800 [overflow-wrap:anywhere]">
    <div className="grid gap-2 md:grid-cols-2">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2">
      <div className="min-w-0">
        <h3 className="font-bold">{name}</h3>
        <p className="text-xs text-slate-600">{category} · {sku}</p>
      </div>
      {edit('info',compact?'Edit product & stock':'Edit product')}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-teal-50 px-3 py-2 text-teal-950">
      <div>
        <div>Opening stock <strong>{stock}</strong></div>
        <div>Stock value <strong>{currency} {money.format(value)}</strong></div>
      </div>
      {!compact&&edit('stock','Edit stock')}
    </div>
    </div>
    {!compact&&<>
      <div className="flex items-center justify-between gap-2">
        <strong>Check stock and prices ({currency.trim()})</strong>{edit('prices','Edit prices')}
      </div>
      <ul className="divide-y rounded-xl border bg-white">
        {rows.map((row,i)=>{
          const warnings=[...priceWarnings(row.cost,row.prices),...boxWarnings(rows,row,currency)];
          return <li key={row.id} className="px-3 py-2">
            <div className="ars-product-review tabular-nums" data-dealer={dealer}>
              <div><strong>{row.label}</strong>
                <p className="text-xs text-slate-600">{row.baseUnits&&row.baseUnits>1?unitCount(row.baseUnits,units[0])+' each':units[i]===row.label?'Stock unit':units[i]}</p>
              </div>
              <div><small>Opening qty</small>{quantities[i]}</div>
              <div><small>Cost</small>{money.format(row.cost??0)}</div>
              <div className="font-bold text-indigo-800"><small>Wholesale</small>{money.format(Number(row.prices[1]))}</div>
              <div><small>Retail</small>{money.format(Number(row.prices[0]))}</div>
              {dealer&&<div><small>Dealer</small>{Number(row.prices[2])?money.format(Number(row.prices[2])):'—'}</div>}
            </div>
            {warnings.length>0&&<p className="mt-1 text-xs font-semibold text-amber-900">{warnings.join(' · ')}</p>}
          </li>;
        })}
      </ul>
      {rows.some(row=>Number(row.baseUnits)>1)&&<p className="text-xs text-slate-600">Check the pack sizes carefully. They stay fixed after saving.</p>}
    </>}
  </section>;
}
