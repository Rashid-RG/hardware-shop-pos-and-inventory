import {usePanelFocus} from '../utils/usePanelFocus';
import React, { useId, type ReactNode } from 'react';
import { ArrowLeft, X } from 'lucide-react';

type EditorDialogFrameProps = {
  title: string;
  subtitle: string;
  section: string;
  closeLabel: string;
  busy?: boolean;
  compact?: boolean;
  onClose: () => void;
  closeOnly?: boolean;
  children: ReactNode;
};

/** Presentation frame for existing editor portals. Callers own form state,
 * close decisions, nested overlays, and submission authorization. */
export function EditorDialogFrame({title,subtitle,section,closeLabel,busy=false,compact=false,onClose,closeOnly,children}:EditorDialogFrameProps) {
  const titleId=useId();
  const panelRef=usePanelFocus<HTMLDivElement>();
  return (
    <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
      data-ars-editor="" className={(compact ? "max-w-xl " : "max-w-4xl ")+"bg-white rounded-2xl shadow-2xl w-full border border-slate-200 max-h-[92dvh] flex flex-col overflow-hidden font-sans relative"}>
      <header className="shrink-0 max-h-[32dvh] overflow-y-auto border-b border-slate-200 bg-white px-4 py-2 pr-24 text-slate-900">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-teal-800">{section}</p>
        <h2 id={titleId} className="text-lg font-bold break-words">{title}</h2>
        <p className="text-sm text-slate-600 break-words">{subtitle}</p>
        {closeOnly?<button type="button" disabled={busy} aria-label={closeLabel} onClick={onClose}
          className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-2 text-sm font-semibold">
          <X className="size-4" aria-hidden="true"/> Close
        </button>:<button type="button" aria-label={"Back · "+closeLabel} title={closeLabel} disabled={busy} onClick={()=>{if(!busy)onClose();}}
          className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50">
          <ArrowLeft className="size-4" aria-hidden="true"/> Back
        </button>}
      </header>
      {children}
    </div>
  );
}
