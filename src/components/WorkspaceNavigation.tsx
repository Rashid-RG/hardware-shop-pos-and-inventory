import React from 'react';
import {ArrowLeft} from 'lucide-react';

export function ReturnLabel({destination}:{destination:string}){
 return <span className="inline-flex items-center justify-center gap-1.5">
  <ArrowLeft className="size-4 shrink-0" aria-hidden="true"/>Back to {destination}
 </span>;
}

type Props={title:string;destination?:string;onBack:()=>void};
export function WorkspaceNavigation({title,destination,onBack}:Props){
 return <div className="flex min-w-0 flex-wrap items-center gap-x-3">
  {destination&&<button type="button" onClick={onBack} title={'Back to '+destination}
    className="flex min-h-8 sm:border-r sm:pr-3 max-w-full items-center gap-1 rounded-md px-1 text-xs font-semibold text-slate-600 hover:bg-amber-50 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-amber-500">
    <ArrowLeft className="size-4 shrink-0" aria-hidden="true"/>
    <span className="truncate">Back to {destination}</span>
  </button>}
  <h1 id="ars-workspace-title" tabIndex={-1} className="break-words font-heading text-base font-bold leading-tight text-slate-900 outline-none sm:text-lg">{title}</h1>
 </div>;
}
