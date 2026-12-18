import {usePanelFocus} from '../utils/usePanelFocus';
import React, { useId, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

type EditorDialogFrameProps = {
  title: string;
  subtitle: string;
  section: string;
  closeLabel: string;
  busy?: boolean;
  compact?: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** Presentation frame for existing editor portals. Callers own form state,
 * close decisions, nested overlays, and submission authorization. */
export function EditorDialogFrame({title,subtitle,section,closeLabel,busy=false,compact=false,onClose,children}:EditorDialogFrameProps) {
  const titleId=useId();
  const panelRef=usePanelFocus<HTMLDivElement>();
  return (
    <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
      className={(compact ? "max-w-xl " : "max-w-4xl ")+"bg-white rounded-2xl shadow-2xl w-full border border-slate-200 max-h-[92dvh] flex flex-col overflow-hidden font-sans relative"}>
      <header className="shrink-0 max-h-[32dvh] overflow-y-auto bg-[#182a45] px-4 py-2 pr-24 text-white">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-amber-300">{section}</p>
        <h2 id={titleId} className="text-lg font-bold break-words">{title}</h2>
        <p className="text-sm text-slate-300 break-words">{subtitle}</p>
        <button type="button" aria-label={"Back · "+closeLabel} title={closeLabel} disabled={busy} onClick={()=>{if(!busy)onClose();}}
          className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-lg border border-white/30 px-2 py-2 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50">
          <ArrowLeft className="size-4" aria-hidden="true"/> Back
        </button>
      </header>
      {children}
    </div>
  );
}
