import {boxWarnings} from '../utils/productPacks';
import {sellingMargin} from '../utils/sellingMargin';
import {priceWarnings,validPrice} from '../utils/productPricing';
import React, {useState} from 'react';
import {ChevronDown} from 'lucide-react';

// The existing form stores retail, wholesale, dealer in that order. Display wholesale first.
const tiers=[{name:'Wholesale',slot:1},{name:'Retail',slot:0},{name:'Dealer',slot:2}] as const;
export type PriceRow = {
  id:string;
  label:string;
  baseUnits?:number;
  cost:number | null;
  prices:readonly (string|number)[];
  change?:(index:number,value:string)=>void;
};
const display = new Intl.NumberFormat('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});

export function SellingPriceTable({rows,currency,id,expandTiers,registration=false}:{
  rows:PriceRow[];currency:string;id?:string;expandTiers?:boolean;registration?:boolean;
}){
  const hasDealer=rows.some(row=>Number(row.prices[2])>0);
  const [expanded,setExpanded]=useState(()=>!!expandTiers||hasDealer);
  const table=React.useRef<HTMLElement>(null);
  const toggleTiers=()=>{
    const invalid=table.current?.querySelector<HTMLInputElement>('input[data-price="dealer"]:invalid');
    if(expanded&&invalid){invalid.focus();invalid.reportValidity();return;}
    setExpanded(!expanded);
  };
  const visible=expanded?tiers:tiers.slice(0,2);
  return <section ref={table} className="ars-price-table col-span-full rounded-xl border border-slate-200 bg-white text-xs" data-expanded={expanded}>
    <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-slate-200 bg-slate-50 px-3 py-2">
      <h4 className="text-sm font-bold text-slate-900">Selling prices ({currency.trim()})</h4>
      <button type="button" aria-expanded={expanded} onClick={toggleTiers}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-indigo-800 hover:bg-indigo-50">
        Dealer prices {hasDealer&&!expanded?'· entered':'(optional)'}
        <ChevronDown aria-hidden="true" className={'size-4 '+(expanded?'rotate-180':'')}/>
      </button>
    </header>
    {!registration&&rows.some(row=>!validPrice(Number(row.prices[1])))&&
      <p className="bg-amber-50 px-3 py-2 text-amber-950">Units without a wholesale price cannot be sold in Wholesale mode.</p>}
    <div className="ars-price-row ars-price-head text-slate-600 font-semibold" aria-hidden="true">
      <span>Unit / cost</span>
      {visible.map(t=><span key={t.name} className={t.slot===1?'text-indigo-800':''}>{t.name}{t.slot===0||t.slot===1&&registration?' *':''}</span>)}
    </div>
    {rows.map((row,i)=>{
      const warnings=[...priceWarnings(row.cost,row.prices),...boxWarnings(rows,row,currency)];
      return <div key={row.id} className="ars-price-row border-t border-slate-100">
        <div className="break-words text-slate-800">
          <strong className="text-sm">{row.label}</strong>{!!row.baseUnits&&row.baseUnits>1&&<span> × {row.baseUnits}</span>}
          <p className="mt-1 text-slate-600">Cost {row.cost==null?'—':display.format(row.cost)}</p>
        </div>
        {visible.map(({name,slot})=>{
          const value=row.prices[slot]??'';
          const required=slot===0||slot===1&&registration;
          const price=Number(value);
          const margin=sellingMargin(price,row.cost);
          return <label key={name} className="block min-w-0">
            <span className="ars-price-caption font-semibold">{name}{required?' *':''}</span>
            {row.change?<input type="number" inputMode="decimal" step="0.01" min="0.01" max="1000000000"
              id={i===0&&slot===0?id:undefined}
              aria-label={row.label+' '+name.toLowerCase()+' price'} data-price={name.toLowerCase()}
              value={value} placeholder={required?'Required':'Not set'} required={required}
              onChange={e=>row.change?.(slot,e.target.value)}
              className={'w-full rounded-lg border px-2 py-2 text-sm tabular-nums text-slate-900 '+(slot===1?'bg-indigo-50 font-semibold':'bg-white')}/>
              :<strong className="block text-sm">{validPrice(price)?display.format(price):'Not set'}</strong>}
            {margin&&<span className={'mt-1 block tabular-nums '+(margin.profit<0?'text-rose-800':'text-emerald-800')}>
              {margin.profit<0?'Below cost · ':''}{display.format(margin.profit)} · {margin.percent}
            </span>}
          </label>;
        })}
        {warnings.length>0&&<p role="status" className="col-span-full rounded-md bg-amber-50 p-2 font-semibold text-amber-950">{row.label} · {warnings.join(' · ')}</p>}
      </div>;
    })}
    <p className="border-t px-3 py-2 text-slate-600">Figures below prices show gross profit and margin before discounts and tax.</p>
  </section>;
}
