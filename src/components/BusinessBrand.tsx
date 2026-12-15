import React,{useState} from 'react';
import ARSBrand from './ARSBrand';
import {sanitizeImageSrc} from '../utils/sanitizeImageSrc';

export const productName='RS Nextward ERP';

export function ProductBrand({dark=false,featured=false}:{dark?:boolean;featured?:boolean}){
 return <div aria-label={productName} className="flex min-w-0 items-center gap-3">
  <span aria-hidden="true" className={'grid shrink-0 place-items-center rounded-xl bg-amber-400 font-heading font-black italic tracking-tighter text-[#10213b] '+(featured?'size-12 text-2xl sm:size-14 sm:text-3xl':'size-10 text-xl')}>RS</span>
  <div className={'min-w-0 font-heading font-extrabold tracking-tight '+(featured?'text-xl sm:text-3xl':'text-lg')+(dark?' text-[#10213b]':' text-white')}>
   Nextward <span className={dark?'text-amber-800':'text-amber-300'}>ERP</span>
  </div>
 </div>;
}

type Profile={id:string;name:string;logoUrl?:string};
export function BusinessBrand({shop}:{shop?:Profile}){
 const [failed,setFailed]=useState('');
 const name=shop?.name?.trim();
 if(!name)return <ProductBrand/>;
 if(name==='ARS Distributors')return <ARSBrand subtitle={productName}/>;
 const logo=sanitizeImageSrc(shop?.logoUrl);
 const initials=name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
 return <div className="flex min-w-0 items-center gap-2.5">
  {logo&&logo!==failed?<img className="size-10 shrink-0 rounded-lg bg-white object-contain p-1" src={logo} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(logo)}/>:
   <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-400 font-bold text-slate-900">{initials}</span>}
  <div className="min-w-0">
   <p title={name} className="line-clamp-2 break-words font-heading text-base font-bold leading-tight text-white">{name}</p>
   <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-amber-300">{productName}</p>
  </div>
 </div>;
}
