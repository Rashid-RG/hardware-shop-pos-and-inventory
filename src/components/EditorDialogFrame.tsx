import React, { useId, type ReactNode } from 'react';
import { X } from 'lucide-react';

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
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId}
      className={(compact ? "max-w-xl " : "max-w-4xl ")+"bg-white rounded-2xl shadow-2xl w-full border border-slate-200 max-h-[92dvh] flex flex-col overflow-hidden font-sans relative"}>
      <header className="shrink-0 bg-[#182a45] px-5 py-4 pr-14 text-white">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-amber-300">ARS Distributors · {section}</p>
        <h2 id={titleId} className="mt-1 text-xl font-bold">{title}</h2>
        <p className="mt-1 text-sm text-slate-300 break-words">{subtitle}</p>
        <button type="button" aria-label={closeLabel} disabled={busy} onClick={()=>{if(!busy)onClose();}}
          className="absolute top-4 right-4 z-10 rounded-lg p-2 text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50">
          <X className="w-5 h-5" aria-hidden="true"/>
        </button>
      </header>
      {children}
    </div>
  );
}
