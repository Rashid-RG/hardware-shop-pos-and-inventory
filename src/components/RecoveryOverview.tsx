import React, {useEffect, useState} from 'react';
import {
  ShieldCheck, History, CloudUpload, HardDrive, Smartphone, Monitor, Cloud,
  CalendarClock, CircleCheck, RotateCcw, Settings2, ChevronRight, ShieldAlert,
  RefreshCw, CircleAlert, type LucideIcon
} from 'lucide-react';

type Item = {label:string; ok?:boolean};
type Account = {computer:Item; phone:Item};
const unknown:Item={label:'Unconfirmed'};
const unchecked:Account={computer:unknown,phone:unknown};

// Only the configured TEST profile may look up phone activity. Inspect does
// not request an OTP, issue a credential or authorize a recovery.
function useAccountStatus(token:string, enabled:boolean) {
  const [status,setStatus]=useState<Account>(unchecked);
  useEffect(()=>{
    setStatus(unchecked);
    if(!enabled)return;
    let request:AbortController|undefined;
    let expires:ReturnType<typeof setTimeout>|undefined;
    function clear() {
      request?.abort();
      clearTimeout(expires);
      setStatus(unchecked);
    }
    async function check(){
      clear();
      if(document.hidden)return;
      const controller=new AbortController();
      request=controller;
      const common={signal:controller.signal,cache:'no-store' as const};
      const headers={Authorization:'Bearer '+token};
      const show=(next:Account)=>{if(!controller.signal.aborted)setStatus(next);};
      const url='/api/admin/cloud-account';
      try{
        const r=await fetch(url,{...common,headers});
        if(!r.ok)return;
        const account=await r.json();
        if(controller.signal.aborted)return;
        if(account.available!==true){
          if(account.reason==='not-configured')show({phone:{label:'Unavailable'},computer:{label:'Service off'}});
          return;
        }
        if(account.registeredRecoveryTest!==true){
          show({phone:{label:'Feature off'},computer:{label:'Check status'}});
          return;
        }
        if(!Array.isArray(account.devices))return;
        const now=Date.now();
        const devices=account.devices.filter((v:any)=>typeof v?.deviceId==='string'&&v.deviceId&&Number.isSafeInteger(v.expiresAt)&&v.expiresAt*1000>now);
        if(devices.length!==1){
          show({computer:{label:devices.length?'Select device':'Check access'},phone:unknown});
          return;
        }
        const {deviceId,expiresAt}=devices[0];
        const response=await fetch(url+'/inspect',{...common,method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({deviceId})});
        if(!response.ok)return;
        const data=await response.json();
        if(controller.signal.aborted||data.deviceId!==deviceId||data.expiresAt!==expiresAt||
          typeof data.envelopeExists!=='boolean'||expiresAt*1000<=Date.now())return;
        const activity=data.phoneActivity;
        const valid=(v:unknown)=>v===null||typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=Date.now()/1000+600;
        const registered=activity&&valid(activity.lastAttempt)&&valid(activity.lastClaim);
        const due=expiresAt*1000-Date.now()<=7*86400000;
        show({computer:due?{label:'Expires '+new Date(expiresAt*1000).toLocaleDateString()}:{label:'Authorized',ok:true},phone:registered?{label:'Registered',ok:true}:unknown});
        expires=setTimeout(clear,Math.min(300000,expiresAt*1000-Date.now()));
      }catch{/* Retain the unconfirmed state if either service is unavailable. */}
    }
    void check();
    const timer=setInterval(check,300000);
    document.addEventListener('visibilitychange',check);
    window.addEventListener('online',check);
    window.addEventListener('ars-device-renewed',check);
    window.addEventListener('ars-recovery-connected',check);
    window.addEventListener('ars-system-suspend',clear);
    window.addEventListener('offline',clear);
    return ()=>{
      request?.abort();clearTimeout(expires);clearInterval(timer);
      document.removeEventListener('visibilitychange',check);
      window.removeEventListener('online',check);
      window.removeEventListener('ars-device-renewed',check);
      window.removeEventListener('ars-recovery-connected',check);
      window.removeEventListener('ars-system-suspend',clear);
      window.removeEventListener('offline',clear);
    };
  },[token,enabled]);
  return status;
}

type Props={
  token:string;windows:boolean;title:string;detail:string;verified:boolean;
  drive:Item;daily:Item;local:Item;storage:string;lowSpace:boolean;notice:string;testStatus:string;
  backupLabel:string;backupBlocked:boolean;working:boolean;
  onBackup:()=>void;onHistory:()=>void;onSettings:()=>void;
  onAccount:()=>void;onTest:()=>void;onRecover:()=>void;
};
export function RecoveryOverview(p:Props){
  const account=useAccountStatus(p.token,p.windows);
  const rows:[LucideIcon,string,Item,()=>void][]=[
    [Cloud,'Google Drive',p.drive,p.onSettings],
    [CalendarClock,'Daily backup',p.daily,p.onSettings],
    [Smartphone,'Phone recovery',account.phone,p.onAccount],
    [Monitor,'This computer',account.computer,p.onAccount],
    [HardDrive,'Local backup',p.local,p.onSettings]
  ];
  const panel='rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm';
  const heading='text-lg font-bold text-[#13294a]';
  const button='flex w-full items-center justify-center gap-2 rounded-lg border border-[#152e51] px-3 py-2 font-semibold disabled:opacity-50';
  const Badge=p.verified?ShieldCheck:ShieldAlert;
  return <section aria-label="Backup and recovery summary" className="space-y-3 text-[#122746]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold tracking-tight">Backup &amp; Recovery</h2>
      <button type="button" onClick={p.onHistory} className="flex items-center gap-2 py-1 font-semibold hover:underline">
        <History size={17}/> Backup history
      </button>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-[#0b1d38] to-[#183b64] p-4 text-white">
      <div className="flex min-w-0 flex-[1_1_250px] items-center gap-3">
        <span className="shrink-0 rounded-full border border-white/20 bg-white/5 p-2 text-amber-300"><Badge size={38} strokeWidth={1.7}/></span>
        <div role="status"><h3 className="text-xl font-bold leading-tight">{p.title}</h3>
          <p className="mt-1 text-sm text-blue-100">{p.detail}</p>
        </div>
      </div>
      <button type="button" onClick={p.onBackup} disabled={p.backupBlocked}
        className="flex items-center justify-center gap-2 rounded-lg bg-amber-400 px-5 py-3 text-base font-bold text-[#102542] shadow-sm hover:bg-amber-300 disabled:opacity-60">
        {p.working?<RefreshCw size={20} className="motion-safe:animate-spin"/>:<CloudUpload size={21}/>}{p.backupLabel}
      </button>
    </div>
    {p.notice&&<p role="status" className="rounded-lg bg-blue-50 p-2 text-sm text-blue-950">{p.notice}</p>}
    <div className="ars-backup-grid grid gap-3">
      <section className={panel}>
        <h3 className={heading}>Protection status</h3>
        <div className="mt-1 divide-y divide-slate-100">
          {rows.map(([Icon,name,item,open])=><button type="button" key={name} onClick={open}
            className="flex min-h-10 w-full flex-wrap items-center justify-between gap-1 rounded px-1 py-2 text-left hover:bg-slate-50">
            <span className="flex items-center gap-2 font-semibold"><Icon size={17}/>{name}</span>
            <span className={'flex items-center gap-1.5 text-sm font-semibold '+(item.ok?'text-emerald-700':'text-amber-800')}>
              {item.ok?<CircleCheck size={16}/>:<CircleAlert size={16}/>}{item.label}
            </span>
          </button>)}
        </div>
        <p role={p.lowSpace?'alert':undefined} className={p.lowSpace?'mt-1 rounded bg-amber-50 p-1 text-xs font-semibold text-amber-900':'mt-1 text-xs text-slate-600'}>{p.storage}</p>
      </section>
      <section className={panel}>
        <h3 className={heading}>Recovery</h3>
        <div className="my-2 space-y-2">
          <p className="flex items-center gap-2 font-semibold"><span className="h-2 w-2 rounded-full bg-amber-500"/>{p.testStatus}</p>
          <p className="text-sm text-slate-600">Check a separate copy without changing your data.</p>
          <button type="button" disabled={p.working} onClick={p.onTest} className={button+' bg-[#152e51] text-white hover:bg-[#214370]'}><ShieldCheck size={17}/>Test recovery</button>
        </div>
        <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
          <h4 className="font-bold">Moving to a new PC?</h4>
          <p className="text-sm text-slate-600">Find a backup and review it before restoring. Keep both offline keys handy.</p>
          {p.windows&&<details className="text-sm"><summary className="cursor-pointer font-semibold">Using a phone authenticator?</summary>
            <ol className="my-2 list-decimal space-y-1 pl-5">
              <li>On the original PC, confirm phone registration and keep the authenticator entry.</li>
              <li>On the replacement PC, sign in with the same Google account and enter a fresh phone code in ARS.</li>
              <li>Test the separate backup and compare records before any replacement.</li>
            </ol>
            <button type="button" disabled={p.working} className={button} onClick={p.onAccount}>Open phone recovery</button>
          </details>}
          <button type="button" disabled={p.working} onClick={p.onRecover} className={button+' hover:bg-slate-50'}><RotateCcw size={17}/>Recover my business</button>
        </div>
      </section>
    </div>
    <button type="button" className={panel+' flex w-full items-center gap-2 text-left font-semibold hover:bg-slate-50'} onClick={p.onSettings}>
      <Settings2 size={18}/>Advanced settings<ChevronRight size={17} className="ml-auto"/>
    </button>
  </section>;
}
