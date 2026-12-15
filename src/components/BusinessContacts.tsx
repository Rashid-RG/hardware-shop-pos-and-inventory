import React from 'react';
import {billContacts} from '../utils/billContacts';

export function PhoneFields({id,value,onChange,className}:{id:string;value:string;onChange:(text:string)=>void;className:string}){
  const parts=value.split(',').map(s=>s.trimStart());
  return <fieldset className="min-w-0 col-span-full">
    <legend className="text-sm font-semibold">Business phones (optional)</legend>
    <div className="grid gap-3 sm:grid-cols-3">
      {['Primary','Phone 2','Phone 3'].map((label,i)=>
        <label key={label} className="min-w-0 text-xs text-slate-600">{label}
          <input id={i?id+'-'+(i+1):id} type="tel" autoComplete={i?'off':'tel'} className={className}
            value={i===2?parts.slice(i).join(','):parts[i]||''}
            onChange={e=>{
              const next=i===2?parts.slice(0,2):parts.slice();
              next[i]=e.target.value;
              onChange(next.join(','));
            }}/>
        </label>)}
    </div>
  </fieldset>;
}

export function BusinessContacts({address,phone,email}:{address?:string;phone?:string;email?:string}){
  return <div className="space-y-1 text-slate-700">
    {billContacts(address,phone,email).map(row=>
      <div key={row.label} className="flex min-w-0 items-start gap-1.5" title={row.label==='Phone'?phone:undefined}>
        <svg aria-label={row.label} role="img" className="mt-px shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={row.path}/></svg>
        <div className="min-w-0 [overflow-wrap:anywhere]">{row.values.map((v,i)=>
          <React.Fragment key={i}>{i>0?' / ':null}<span className="inline-block max-w-full">{v}</span></React.Fragment>)}</div>
      </div>)}
  </div>;
}
