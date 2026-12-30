import {usePanelFocus} from '../utils/usePanelFocus';
import React, {useState, type ReactNode} from 'react';
import {Maximize2, Minimize2} from 'lucide-react';

type SidePanelFrameProps = {
  id?: string;
  onResizePanel?:()=>void;
  'aria-label': string;
  children: ReactNode;
};

/** Layout only. Callers retain ownership of close, editing, confirmation
 * and transaction state. The backdrop never discards records or work. */
export function SidePanelFrame({id,'aria-label':label,children,onResizePanel}:SidePanelFrameProps) {
  const [expanded,setExpanded]=useState(false);
  const panelRef=usePanelFocus<HTMLElement>();
  return (
    <div className="fixed inset-0 z-[100] flex justify-end bg-slate-950/30">
      <section id={id} ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}
        data-ars-panel={expanded?'expanded':'standard'} className={'flex h-full min-h-0 w-full flex-col overflow-hidden bg-slate-50 font-sans shadow-2xl '+(expanded?'':'md:w-[min(88vw,72rem)]')}>
        <div className="hidden shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1 text-slate-700 md:flex">
          <span className="truncate text-xs font-semibold">{label}</span>
          <button type="button" aria-pressed={expanded} onClick={()=>{setExpanded(v=>!v);onResizePanel?.();}}
            className="inline-flex items-center gap-2 rounded px-2 py-1 text-xs font-semibold hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-blue-700">
            {expanded?<Minimize2 className="h-3.5 w-3.5" aria-hidden="true"/>:<Maximize2 className="h-3.5 w-3.5" aria-hidden="true"/>}
            {expanded?'Restore side panel':'Expand panel'}
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
