import {BusinessContacts} from './BusinessContacts';
import React from 'react';
import {documentLogo} from '../utils/businessLogo';

type Props={
 id:string;name:string;logo:string;address?:string;phone?:string;email?:string;
 busy:boolean;setup?:boolean;onFile:(file:File)=>void;onRemove:()=>void;
};
export default function BusinessLogoEditor({id,name,logo,address,phone,email,busy,setup,onFile,onRemove}:Props){
 const src=documentLogo(name,logo);
 const help=id+'-help';
 return <div className="min-w-0">
   <label htmlFor={id} className="block text-sm font-semibold text-slate-800">Business logo{setup?' (optional)':''}</label>
   <p id={help} className="my-1 text-xs text-slate-600">PNG, JPG or WebP up to 5 MB. Used on invoices, receipts and reports.</p>
   <div className="grid min-w-0 gap-2">
    <input id={id} type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" aria-describedby={help}
     className="w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-xs file:mr-2 file:rounded file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:font-semibold file:text-white"
     onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);}}/>
    <div className="mt-1 flex flex-wrap min-w-0 items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
     {src&&<img src={src} alt="Company logo preview" className="h-12 w-16 shrink-0 object-contain"/>}
     <div className="min-w-0 flex-1 basis-48 break-words">
      {setup&&<p className="text-[10px] font-bold uppercase tracking-wide text-slate-600">Invoice header preview</p>}
      <p className="text-sm font-bold text-slate-950">{name.trim()||'Your business name'}</p>
      <div className="mt-1 text-xs"><BusinessContacts address={address} phone={phone} email={email}/></div>
      <p role="status" className="text-xs text-slate-600">{busy?'Preparing logo…':logo&&!documentLogo('',logo)?'Upload a local image for reliable printing.':!setup&&logo?'Save Company Profile to apply this logo.':!logo&&src?'Default ARS logo':''}</p>
     </div>
     {logo&&<button type="button" disabled={busy} className="shrink-0 rounded border px-2 py-2 text-xs font-semibold" onClick={onRemove}>Remove logo</button>}
    </div>
   </div>
 </div>;
}
