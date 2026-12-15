import React,{useState} from 'react';
import {rsNextwardLogoDataUrl} from '../utils/rsNextwardPrintLogo';
import ARSBrand from './ARSBrand';
import {sanitizeImageSrc} from '../utils/sanitizeImageSrc';

export const productName='RS Nextward ERP';

export function ProductBrand({dark=false,featured=false}:{dark?:boolean;featured?:boolean}){
 return <div aria-label={productName} className="flex min-w-0 items-center gap-3">
  <img alt="RS Nextward" width={350} height={72} src={rsNextwardLogoDataUrl}
   className={'min-w-0 object-contain '+(featured?'w-48 sm:w-64':'w-32')+(dark?' mix-blend-multiply':' invert mix-blend-screen')}/>
  <span className={'rounded-md bg-amber-400 px-2 py-1 font-heading font-extrabold tracking-wide text-[#10213b] '+(featured?'text-base':'text-xs')}>ERP</span>
 </div>;
}

type Profile={id:string;name:string;logoUrl?:string};
export function BusinessBrand({shop}:{shop?:Profile}){
 const [failed,setFailed]=useState('');
 const name=shop?.name?.trim();
 if(!name)return <ProductBrand/>;
 const logo=sanitizeImageSrc(shop?.logoUrl);
 if(name==='ARS Distributors'&&!logo)return <ARSBrand subtitle={productName}/>;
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
