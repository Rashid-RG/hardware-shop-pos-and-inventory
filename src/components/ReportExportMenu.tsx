import {readArsPdf} from '../utils/verifiedPdf';
import React,{useState} from 'react';
import {Download} from 'lucide-react';
import type {StoreSettings} from '../types';
import {BusinessReport,saveReportCsv,printBusinessReport,downloadReport} from '../utils/businessReport';
export function ReportExportMenu({report,settings,shareStatement=false}:{shareStatement?:boolean;report:()=>BusinessReport | Promise<BusinessReport>;settings:StoreSettings}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function run(format:string) {
   setError('');
   setBusy(true);
   let preview: Window | null = null;
   try {
     if (format === 'print') {
       preview = window.open('', '_blank', 'width=1100,height=800');
       if (!preview) throw new Error('Allow the report popup in your browser.');
       preview.opener = null;
     }
     const data = await report();
     if (format === 'csv') saveReportCsv(data, settings);
     else if (preview) printBusinessReport(data, settings, preview);
     else if (format === 'pdf' || format === 'share') {
       const session = JSON.parse(sessionStorage.getItem('hardware_shop_session') || 'null');
       if (!session?.token) throw new Error('Sign in again to download the PDF.');
       const headers = new Headers({Authorization:'Bearer '+session.token,'Content-Type':'application/json'});
       if (settings.activeShopId) headers.set('X-Shop-Id',settings.activeShopId);
       const response = await fetch('/api/reports/render-pdf',{method:'POST',headers,body:JSON.stringify(data)});
       if (!response.ok) {
         const result = await response.json().catch(()=>({}));
         throw new Error(result.error || 'PDF export failed.');
       }
       if (!response.headers.get('Content-Type')?.includes('application/pdf')) throw new Error('Unexpected PDF response.');
       const pdf=await readArsPdf(response);
       if(format==='share'){
         const files=[new File([pdf],data.filename+'.pdf',{type:'application/pdf'})];
         if(!navigator.share||!navigator.canShare?.({files}))throw Error('Download the PDF and attach it in WhatsApp on this device.');
         try{await navigator.share({files,title:data.title});}
         catch(e){if((e as Error).name!=='AbortError')throw Error('Sharing unavailable. Download the PDF and attach it in WhatsApp.');}
       }else downloadReport(pdf,data.filename+'.pdf');
     } else {
       const {exportBusinessWorkbook} = await import('../utils/reportWorkbook');
       await exportBusinessWorkbook(data,settings);
     }
   } catch (error) {
     preview?.close();
     setError(error instanceof Error ? error.message : 'Export failed.');
   } finally {
     setBusy(false);
   }
 }
 return <div className="flex flex-wrap items-center gap-2"> {shareStatement&&<button type="button" disabled={busy} onClick={()=>run('share')} className="rounded-lg bg-emerald-800 px-3 py-2 text-xs font-bold text-white">Share statement PDF</button>}<details className="ars-export">
   <summary className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"><Download aria-hidden="true" className="mr-1 inline h-4 w-4"/>{busy?'Preparing…':'Export / print'}</summary>
   <div className="flex flex-wrap items-center gap-1"><button type="button" disabled={busy} onClick={()=>run('xlsx')} aria-label="Advanced Excel" className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-900 disabled:opacity-50">{busy?'Preparing…':'Advanced Excel'}</button><button type="button" disabled={busy} onClick={()=>run('pdf')} aria-label="Download PDF" className="rounded-lg bg-slate-900 text-white px-3 py-2 text-xs font-semibold disabled:opacity-50">Download PDF</button><button type="button" disabled={busy} onClick={()=>run('print')} aria-label="Print preview" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">Print preview</button><button type="button" disabled={busy} onClick={()=>run('csv')} aria-label="CSV" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">CSV</button></div>
 </details>{error&&<span role="alert" className="text-xs text-rose-700">{error}</span>}</div>;
}
