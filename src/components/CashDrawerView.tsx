import {useResumeSection} from './WorkspaceResume';
import {useWorkCopy} from './WorkRecovery';
import { reportTime } from '../utils/reporting';
import { ReportExportMenu } from './ReportExportMenu';
import type { BusinessReport } from '../utils/businessReport';
import React, { useState, useRef } from 'react';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import { notify } from '../utils/notifications';
import {
  Timer,
  ArrowDownCircle,
  ArrowUpCircle,
  Clock,
  DollarSign,
  CheckCircle2,
  AlertCircle,
  History,
} from 'lucide-react';
import { CashShift, SalesTransaction } from '../types';

import type { StoreSettings } from '../types';
interface CashDrawerViewProps {
  taxConfig?: StoreSettings;
  cashShifts: CashShift[];
  transactions: SalesTransaction[];
  authToken: string;
  onRefreshDb: () => void;
}

function fmt(n: number) {
  return `Rs.${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function CashDrawerView({ taxConfig, cashShifts, transactions, authToken, onRefreshDb }: CashDrawerViewProps) {
  const authFetch = (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${authToken}`);
    if(taxConfig?.activeShopId)headers.set('X-Shop-Id',taxConfig.activeShopId);
    if (!headers.has('Content-Type') && init?.body) headers.set('Content-Type', 'application/json');
    return fetch(url, { ...init, headers });
  };

  const openShift = cashShifts.find((s) => s.status === 'Open') || null;
  const closedShifts = cashShifts.filter((s) => s.status === 'Closed').sort((a, b) => b.openedAt.localeCompare(a.openedAt));

  const [count,setCount]=useState<{id:string;incoming:number;outgoing:number;expected:number}|null>(null);
  const [failed,setFailed]=useState(false);
  const [check,refreshCount]=useState(0);
  React.useEffect(()=>{
    setCount(null);setFailed(false);
    if(!openShift)return;
    const c=new AbortController();
    authFetch('/api/shifts/current/cash',{signal:c.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error();
      const v=await r.json();
      if(v?.id!==openShift.id||![v.expected,v.incoming,v.outgoing].every(Number.isFinite))throw Error();
      if(!c.signal.aborted)setCount(v);
    }).catch(()=>{if(!c.signal.aborted)setFailed(true);});
    return ()=>c.abort();
  },[authToken,taxConfig?.activeShopId,openShift?.id,check,transactions]);
  const confirmed=!!count&&count.id===openShift?.id;
  const liveExpectedCash=confirmed?count.expected:0;

  const [workspace,setWorkspace] = useState<'current'|'close'|'history'>('current');
  const [floatAmount, setFloatAmount] = useState('');
  const [actualCash, setActualCash] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const shiftLock=useRef(false);
  const [uncertain,setUncertain]=useState(false);
  const [closingShiftId,setClosingShiftId]=useState('');
  useResumeSection(workspace,['current','close','history'] as const,setWorkspace);
  const finishCashDrawerDraft=useWorkCopy('Cash drawer',true,{floatAmount,actualCash,closingNote,closingShiftId},d=>{
    if(uncertain||d.closingShiftId&&openShift?.id!==d.closingShiftId)return false;
    setFloatAmount(d.floatAmount);setActualCash(d.actualCash);setClosingNote(d.closingNote);
    setClosingShiftId(d.closingShiftId);
  },uncertain,!!(floatAmount||actualCash||closingNote));

  const shiftDraftDirty=!!(floatAmount||actualCash||closingNote);
  useWorkspaceBlocker(()=>shiftLock.current||isBusy||shiftDraftDirty||uncertain);
  const switchWorkspace=(id:'current'|'close'|'history')=>{if(shiftLock.current||isBusy)return;setWorkspace(id);};
  const discardShiftDraft=()=>{if(shiftLock.current||isBusy||uncertain||!window.confirm('Discard unrecorded cash shift details? No shift will be opened or closed.'))return;finishCashDrawerDraft();setFloatAmount('');setActualCash('');setClosingNote('');setClosingShiftId('');};

  const handleOpenShift = async () => {
    if(shiftLock.current||isBusy||uncertain||openShift||!taxConfig?.activeShopId)return;
    const float = parseFloat(floatAmount);
    if (!floatAmount.trim() || !Number.isFinite(float) || float < 0) return notify.warning('Enter a valid opening float amount.');
    shiftLock.current=true;setIsBusy(true);
    try {
      const res = await authFetch('/api/shifts/open', { method: 'POST', body: JSON.stringify({ openingFloat: float }) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Failed to open shift' }));
        notify.warning(data.error || 'Failed to open shift.');
        if(res.status>=500)setUncertain(true);
        return;
      }
      finishCashDrawerDraft();notify.success('Cash shift opened successfully.');
      setFloatAmount('');
      await onRefreshDb();
    } catch {
      setUncertain(true);notify.warning('Shift result needs review. Refresh and verify recorded shift status before another action.');
    } finally {
      shiftLock.current=false;setIsBusy(false);
    }
  };

  const handleCloseShift = async () => {
    if (!openShift||shiftLock.current||isBusy||uncertain||!taxConfig?.activeShopId||closingShiftId!==openShift.id) {notify.warning('Check the active shift and re-enter the cash count if the shift changed.');return;}
    if(!confirmed)return notify.warning('Verify the expected office cash first.');
    const actual = parseFloat(actualCash);
    if (!actualCash.trim() || !Number.isFinite(actual) || actual < 0) return notify.warning('Enter the actual cash amount in drawer.');
    shiftLock.current=true;setIsBusy(true);
    try {
      const res = await authFetch(`/api/shifts/${openShift.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ closingCash: actual, expectedCash: liveExpectedCash, notes: closingNote }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Failed to close shift' }));
        if(res.status===409)refreshCount(n=>n+1);
        notify.warning(data.error || 'Failed to close shift.');
        if(res.status>=500)setUncertain(true);
        return;
      }
      finishCashDrawerDraft();notify.success('Cash shift closed and reconciliation saved.');
      setWorkspace('history');
      setActualCash('');
      setClosingNote('');setClosingShiftId('');
      await onRefreshDb();
    } catch {
      setUncertain(true);notify.warning('Shift result needs review. Refresh and verify recorded shift status before another action.');
    } finally {
      shiftLock.current=false;setIsBusy(false);
    }
  };

  const variance = confirmed && openShift && actualCash !== '' && !isNaN(parseFloat(actualCash))
    ? parseFloat(actualCash) - liveExpectedCash
    : null;

  return (
    <div className="space-y-3">
      <nav aria-label="Cash shift workspaces" className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
        {([['current','Current shift'],['close','Closing reconciliation'],['history','Shift history']] as const).filter(([id])=>id!=='close'||openShift).map(([id,label])=><button key={id} type="button" aria-pressed={workspace===id} onClick={()=>switchWorkspace(id)} className={workspace===id?'rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white':'rounded-lg px-3 py-2 text-xs font-semibold text-slate-600'}>{label}</button>)}
        <span className="ml-auto text-xs font-medium text-slate-500">{openShift?'Shift open':'No active shift'}</span>
      </nav>

      {workspace==='history'&&taxConfig&&<ReportExportMenu settings={taxConfig} report={()=>({title:'Closed cash shift reconciliation',filename:'ars-cash-shifts',period:'All closed shifts available to this workspace',headers:['Cashier','Opened','Closed','Opening float (LKR)','Expected cash (LKR)','Closing cash (LKR)','Difference (LKR)','Notes'],moneyColumns:[3,4,5,6],rows:closedShifts.map(s=>[s.cashierName,reportTime(s.openedAt),reportTime(s.closedAt||''),s.openingFloat,s.expectedCash??'',s.closingCash??'',s.cashDifference??'',s.notes||'']),summary:[{label:'Closed shifts',value:closedShifts.length},{label:'Recorded net variance (LKR)',value:closedShifts.reduce((a,s)=>a+(s.cashDifference??0),0)}]})}/>}
      {shiftDraftDirty&&!uncertain&&<div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs"><span>Unrecorded cash shift details are retained until you record or discard them.</span><button type="button" disabled={isBusy} onClick={discardShiftDraft} className="font-semibold underline">Discard unrecorded details</button></div>}
      {uncertain&&<div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">Shift result not confirmed. Review the current shift and history before recording another action. <button type="button" disabled={isBusy} onClick={async()=>{if(shiftLock.current)return;shiftLock.current=true;setIsBusy(true);try{await onRefreshDb();}catch{notify.warning('Refresh unavailable.');}finally{shiftLock.current=false;setIsBusy(false);}}} className="underline">Refresh records</button> <button type="button" disabled={isBusy} onClick={()=>{if(shiftLock.current||!window.confirm('Have you independently verified the recorded shift and cash details? This does not retry or submit an operation.'))return;setUncertain(false);finishCashDrawerDraft();setFloatAmount('');setActualCash('');setClosingNote('');setClosingShiftId('');}} className="underline">Acknowledge after review</button></div>}
      {/* Current shift card */}
      <div className={workspace==='history'?'hidden':'grid grid-cols-1 lg:grid-cols-2 gap-3'}>
        <div className={`rounded-xl border p-3 shadow-xs ${openShift ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-slate-100'}`}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              {openShift ? (
                <span className="flex items-center gap-1.5 text-emerald-700 font-semibold text-sm"><CheckCircle2 className="w-4 h-4" /> Shift Open</span>
              ) : (
                <span className="flex items-center gap-1.5 text-slate-500 font-semibold text-sm"><AlertCircle className="w-4 h-4" /> No Active Shift</span>
              )}
            </div>
            {openShift && (
              <span className="text-[10px] bg-emerald-100 text-emerald-700 font-mono px-2 py-1 rounded-full">{openShift.id.slice(-6).toUpperCase()}</span>
            )}
          </div>

          {openShift ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white rounded-lg p-3 border border-emerald-100">
                  <p className="text-[10px] text-slate-400 uppercase font-semibold">Opening Float</p>
                  <p className="font-bold text-slate-900 text-lg mt-1">{fmt(openShift.openingFloat)}</p>
                </div>
                <div className="bg-white rounded-lg p-3 border border-emerald-100">
                  <p className="text-[10px] text-slate-400 uppercase font-semibold">Expected office cash</p>
                  <p className="font-bold text-indigo-700 text-lg mt-1">{confirmed?fmt(liveExpectedCash):failed?'Check required':'Checking…'}</p>
                </div>
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                Opened: {reportTime(openShift.openedAt)}
                {openShift.cashierName && ` by ${openShift.cashierName}`}
              </div>

              {/* Close shift form */}
              {workspace==='current' && <button type="button" onClick={()=>{refreshCount(n=>n+1);switchWorkspace('close');}} className="w-full rounded-lg bg-[#182a45] py-2 text-xs font-bold text-white">Start closing reconciliation</button>}
              <div hidden={workspace!=='close'} className="border-t border-emerald-200 pt-3 space-y-2">
                <label htmlFor="ars-shift-actual-cash-in-drawer" className="block text-xs font-semibold text-slate-700">Actual Cash in Drawer</label>
                <input id="ars-shift-actual-cash-in-drawer"
                  type="number" min="0" step="0.01"
                  value={actualCash}
                  onChange={(e) => {if(!actualCash&&!closingNote)setClosingShiftId(openShift?.id||'');setActualCash(e.target.value);}}
                  placeholder="Count and enter cash amount..."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-200"
                />
                {variance !== null && (
                  <div className={`text-xs font-semibold px-3 py-2 rounded-lg ${Math.abs(variance) < 0.01 ? 'bg-emerald-100 text-emerald-700' : variance > 0 ? 'bg-blue-50 text-blue-700' : 'bg-rose-50 text-rose-600'}`}>
                    {Math.abs(variance) < 0.01
                      ? '✓ Cash balanced perfectly'
                      : variance > 0
                      ? `↑ Surplus: +${fmt(variance)}`
                      : `↓ Shortage: ${fmt(variance)}`}
                  </div>
                )}
                <input
                  value={closingNote}
                  onChange={(e) => {if(!actualCash&&!closingNote)setClosingShiftId(openShift?.id||'');setClosingNote(e.target.value);}}
                  placeholder="Closing note (optional)..."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <button
                  onClick={handleCloseShift}
                  disabled={!confirmed || isBusy || actualCash === ''}
                  className="w-full flex items-center justify-center gap-2 bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold py-2.5 rounded-lg transition disabled:opacity-50"
                >
                  <ArrowDownCircle className="w-4 h-4" />
                  {isBusy ? 'Closing...' : 'Close Shift'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">Open a new shift to start accepting cash payments.</p>
              <label htmlFor="ars-shift-opening-float-rs" className="block text-xs font-semibold text-slate-700">Opening Float (Rs.)</label>
              <input id="ars-shift-opening-float-rs"
                type="number" min="0" step="0.01"
                value={floatAmount}
                onChange={(e) => setFloatAmount(e.target.value)}
                placeholder="e.g. 5000"
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-200"
              />
              <button
                onClick={handleOpenShift}
                disabled={isBusy || floatAmount === ''}
                className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-semibold py-2.5 rounded-lg transition disabled:opacity-50"
              >
                <ArrowUpCircle className="w-4 h-4" />
                {isBusy ? 'Opening...' : 'Open Shift'}
              </button>
            </div>
          )}
        </div>

        {/* Quick stats */}
        <div className="space-y-4">
          {openShift ? (
            <>
              <div className="bg-white rounded-xl border border-slate-100 p-4 shadow-xs">
                <p className="text-[10px] font-semibold text-slate-400 uppercase mb-3">Shift Summary</p>
                <div className="space-y-2 text-xs text-slate-700">
                  <div className="flex justify-between"><span>Cash in</span><span className="font-mono">{confirmed?fmt(count.incoming):'—'}</span></div>
                  <div className="flex justify-between"><span>Cash out</span><span className="font-mono">{confirmed?fmt(count.outgoing):'—'}</span></div>
                  <div className="flex justify-between"><span>Opening float</span><span className="font-mono">{fmt(openShift.openingFloat)}</span></div>
                  <div className="flex justify-between font-semibold border-t border-slate-100 pt-2"><span>Expected total</span><span className="font-mono text-indigo-600">{confirmed?fmt(liveExpectedCash):failed?'Check required':'Checking…'}</span></div>
                </div>
              </div>
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4 text-xs text-amber-800">
                <DollarSign className="w-4 h-4 mb-1" />
                Count all office cash for this shop. Include confirmed handovers. Exclude bank deposits and cash still held by representatives.
                <button type="button" disabled={isBusy} className="block mt-2 font-semibold underline" onClick={()=>refreshCount(n=>n+1)}>Refresh expected cash</button>
              </div>
            </>
          ) : (
            <div className="bg-slate-50 border border-slate-100 rounded-xl p-6 flex flex-col items-center justify-center text-center min-h-[150px]">
              <Timer className="w-8 h-8 text-slate-300 mb-2" />
              <p className="text-xs text-slate-500">No active shift. Open a shift when you start your day.</p>
            </div>
          )}
        </div>
      </div>

      {/* Shift history */}
      <div hidden={workspace!=='history'} className="bg-white rounded-xl border border-slate-100 shadow-xs overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-400" />
          <span className="font-semibold text-sm text-slate-700">Shift History</span>
          <span className="ml-auto text-xs text-slate-400">{closedShifts.length} shifts</span>
        </div>
        {closedShifts.length === 0 ? (
          <div className="text-center py-10 text-slate-400 text-xs">No closed shifts yet.</div>
        ) : (
          <div className="max-h-[68dvh] overflow-auto overscroll-contain">
            <table className="w-full min-w-[980px] text-xs text-left">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-400 text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-2">Shift ID</th>
                  <th className="px-3 py-2">Opened</th>
                  <th className="px-3 py-2">Closed</th>
                  <th className="px-3 py-2">Cashier</th>
                  <th className="px-3 py-2 text-right">Float</th>
                  <th className="px-3 py-2 text-right">Net cash change</th>
                  <th className="px-3 py-2 text-right">Expected</th>
                  <th className="px-3 py-2 text-right">Actual</th>
                  <th className="px-3 py-2 text-right">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {closedShifts.map((s) => {
                  const cashSales = (s.expectedCash ?? s.openingFloat) - s.openingFloat;
                  const v = s.closingCash != null ? s.closingCash - (s.expectedCash ?? s.openingFloat) : null;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/50">
                      <td className="px-3 py-2 font-mono text-slate-500">{s.id.slice(-8).toUpperCase()}</td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{reportTime(s.openedAt)}</td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{s.closedAt ? reportTime(s.closedAt) : '—'}</td>
                      <td className="px-3 py-2 text-slate-700">{s.cashierName || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">{fmt(s.openingFloat)}</td>
                      <td className="px-3 py-2 text-right font-mono text-indigo-600">{fmt(cashSales)}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-900">{fmt(s.expectedCash ?? s.openingFloat)}</td>
                      <td className="px-3 py-2 text-right font-mono">{s.closingCash != null ? fmt(s.closingCash) : '—'}</td>
                      <td className={`px-3 py-2 text-right font-mono font-bold ${v == null ? 'text-slate-400' : Math.abs(v) < 0.01 ? 'text-emerald-600' : v > 0 ? 'text-blue-600' : 'text-rose-600'}`}>
                        {v == null ? '—' : `${v >= 0 ? '+' : ''}${fmt(v)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
