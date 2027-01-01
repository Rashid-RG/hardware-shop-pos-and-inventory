import {sellingMargin} from '../utils/sellingMargin';
import React from 'react';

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

export function SellingPriceTable({rows,currency,id}:{
  rows:PriceRow[];currency:string;id?:string;
}){
  return <section className="ars-price-table col-span-full rounded-xl border border-slate-200 bg-white text-xs">
    <header className="border-b border-slate-200 bg-slate-50 px-3 py-2">
      <h4 className="font-bold text-slate-900">Selling prices ({currency.trim()})</h4>
      <p className="mt-1 text-slate-600">Each price shows gross profit and margin before discounts and tax.</p>
    </header>
    <div className="ars-price-row ars-price-head text-slate-600 font-semibold" aria-hidden="true">
      <span>Unit / cost</span>{tiers.map(t=><span key={t}>{t}</span>)}
    </div>
    {rows.map((row,i)=><div key={row.id} className="ars-price-row border-t border-slate-100">
      <div className="break-words text-slate-800">
        <strong>{row.label}</strong>{!!row.baseUnits&&row.baseUnits>1&&<span> × {row.baseUnits}</span>}
        <p className="mt-1 text-slate-600">Cost {row.cost==null?'—':display.format(row.cost)}</p>
      </div>
      {tiers.map((tier,index)=>{
        const value=row.prices[index]??'';
        const price=Number(value);
        const valid=price>0&&price<=1e9&&Math.round(price*100)/100===price;
        const margin=sellingMargin(price,row.cost);
        return <label key={tier} className="block min-w-0">
          <span className="ars-price-caption font-semibold">{tier}</span>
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
    <p className="border-t px-3 py-2 text-slate-600">Wholesale and Dealer are optional. A blank price makes that unit unavailable in that mode.</p>
  </section>;
}
