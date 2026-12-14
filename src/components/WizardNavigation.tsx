import React from 'react';
import {Check, ChevronLeft, ChevronRight} from 'lucide-react';

type WizardProgressProps = {steps:readonly string[];step:number};
export function WizardProgress({steps,step}:WizardProgressProps){
  return <nav aria-label="Workflow progress" className="shrink-0 border-b border-slate-200 bg-white px-3 py-3">
    <ol className="flex items-start gap-2">{steps.map((label,index)=><li key={index} aria-current={index===step?'step':undefined} className="min-w-0 flex-1">
      <div className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-2"><span className={'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold '+(index===step?'bg-[#182a45] text-white':index<step?'bg-amber-100 text-amber-900':'bg-slate-100 text-slate-500')}>{index<step?<Check className="h-4 w-4" aria-hidden="true"/>:index+1}</span><span className={'break-words text-xs '+(index===step?'font-bold text-slate-900':'text-slate-600')}>{label}</span></div>
    </li>)}</ol>
    <p className="mt-2 text-xs text-slate-500">Step {step+1} of {steps.length}</p>
  </nav>;
}

type WizardNavigationProps={step:number;lastStep:number;busy?:boolean;nextDisabled?:boolean;onBack:()=>void;onNext:()=>void};
export function WizardNavigation({step,lastStep,busy=false,nextDisabled=false,onBack,onNext}:WizardNavigationProps){
  return <>
    {step>0&&<button type="button" disabled={busy} onClick={()=>{if(!busy&&step>0)onBack();}} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold disabled:opacity-50"><ChevronLeft className="h-4 w-4" aria-hidden="true"/>Previous step</button>}
    {step<lastStep&&<button type="button" disabled={busy||nextDisabled} onClick={()=>{if(!busy&&!nextDisabled&&step<lastStep)onNext();}} className="inline-flex items-center gap-1 rounded-lg bg-[#182a45] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Next<ChevronRight className="h-4 w-4" aria-hidden="true"/></button>}
  </>;
}
