import {sellingMargin} from '../utils/sellingMargin';
import React, {useState} from 'react';
import {ChevronDown} from 'lucide-react';

const tiers = ['Retail','Wholesale','Dealer'] as const;
export type PriceRow = {
  id:string;
  label:string;
  baseUnits?:number;
  cost:number | null;
  prices:readonly (string|number)[];
  change?:(index:number,value:string)=>void;
};
const display = new Intl.NumberFormat('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});

export function SellingPriceTable({rows,currency,id,stockColumns,expandTiers}:{
  rows:PriceRow[];currency:string;id?:string;
  stockColumns?:(index:number)=>React.ReactNode;
  expandTiers?:boolean;
}){
  const hasTiers=rows.some(row=>row.prices.slice(1).some(price=>Number(price)>0));
  const [expanded,setExpanded]=useState(()=>!!expandTiers||hasTiers);
  const table=React.useRef<HTMLElement>(null);
  const toggleTiers=()=>{
    // A hidden, invalid price would leave the operator unable to finish the form.
    const invalid=table.current?.querySelector<HTMLInputElement>('input[data-price]:not([data-price="retail"]):invalid');
    if(expanded&&invalid){invalid.focus();invalid.reportValidity();return;}
    setExpanded(!expanded);
  };
  const visible=expanded?tiers:tiers.slice(0,1);
  return <section ref={table} className="ars-price-table col-span-full rounded-xl border border-slate-200 bg-white text-xs"
    data-stock={!!stockColumns} data-expanded={expanded}>
    <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-slate-200 bg-slate-50 px-3 py-2">
      <h4 className="text-sm font-bold text-slate-900">{stockColumns?'Stock & prices':'Selling prices'} ({currency.trim()})</h4>
      <button type="button" aria-expanded={expanded} onClick={toggleTiers}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-indigo-800 hover:bg-indigo-50">
        Wholesale &amp; dealer {hasTiers&&!expanded?'· prices entered':''}
        <ChevronDown aria-hidden="true" className={'size-4 '+(expanded?'rotate-180':'')}/>
      </button>
    </header>
    {expanded&&<p className="px-3 py-2 text-slate-600">Leave a wholesale or dealer price blank to disable that unit in that mode.</p>}
    <div className="ars-price-row ars-price-head text-slate-600 font-semibold" aria-hidden="true">
      <span>Unit / cost</span>{stockColumns&&<><span>Pack size</span><span>Opening qty</span></>}
      {visible.map(t=><span key={t}>{t}{t==='Retail'?' *':''}</span>)}
    </div>
    {rows.map((row,i)=><div key={row.id} className="ars-price-row border-t border-slate-100">
      <div className="break-words text-slate-800">
        <strong className="text-sm">{row.label}</strong>{!stockColumns&&!!row.baseUnits&&row.baseUnits>1&&<span> × {row.baseUnits}</span>}
        <p className="mt-1 text-slate-600">Cost {row.cost==null?'—':display.format(row.cost)}</p>
      </div>
      {stockColumns?.(i)}
      {visible.map((tier,index)=>{
        const value=row.prices[index]??'';
        const price=Number(value);
        const valid=price>0&&price<=1e9&&Math.round(price*100)/100===price;
        const margin=sellingMargin(price,row.cost);
        return <label key={tier} className="block min-w-0">
          <span className="ars-price-caption font-semibold">{tier}{index?'':' *'}</span>
          {row.change?<input type="number" inputMode="decimal" step="0.01" min="0.01" max="1000000000"
            id={i===0&&!index?id:undefined}
            aria-label={row.label+' '+tier.toLowerCase()+' price'} data-price={tier.toLowerCase()}
            value={value} placeholder={index?'Not set':'Required'} required={!index}
            onChange={e=>row.change?.(index,e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2 py-2 font-mono text-sm text-slate-900"/>
            :<strong className="block text-sm">{valid?display.format(price):'Not set'}</strong>}
          {margin&&<span className={'mt-1 block tabular-nums '+(margin.profit<0?'text-rose-800':'text-emerald-800')}>
            {margin.profit<0?'Below cost · ':''}{display.format(margin.profit)} · {margin.percent}
          </span>}
        </label>;
      })}
    </div>)}
    <p className="border-t px-3 py-2 text-slate-600">Figures below prices show gross profit and margin before discounts and tax.</p>
  </section>;
}
