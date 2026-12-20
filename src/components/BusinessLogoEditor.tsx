import {BusinessContacts} from './BusinessContacts';
import React from 'react';
import {ImagePlus, ReceiptText} from 'lucide-react';
import {documentLogo} from '../utils/businessLogo';

type Props={
 id:string;name:string;logo:string;address?:string;phone?:string;email?:string;
 busy:boolean;setup?:boolean;onFile:(file:File)=>void;onRemove:()=>void;
};
export default function BusinessLogoEditor({id,name,logo,address,phone,email,busy,setup,onFile,onRemove}:Props){
 const src=documentLogo(name,logo);
 const help=id+'-help';
 if(setup)return <section className="setup-branding" aria-label="Invoice branding">
   <h2><ReceiptText size={16} aria-hidden="true"/>Invoice header preview</h2>
   <div className="setup-paper">
     <div className="setup-letterhead">
       {src?<img src={src} alt="Company logo preview"/>:<span aria-hidden="true"><ImagePlus size={22}/></span>}
       <div>
         <strong>{name.trim()||'Your business name'}</strong>
         <BusinessContacts address={address} phone={phone} email={email}/>
       </div>
     </div>
     <div aria-hidden="true" className="setup-paper-lines"><i/><i/><i/></div>
   </div>
   <div className="setup-artwork">
     <label htmlFor={id}>Business logo <span>(optional)</span></label>
     <p id={help}>PNG, JPG or WebP up to 5 MB. Used on invoices, receipts and reports.</p>
     <div className="setup-file-row">
       <label className="setup-file">
         <ImagePlus size={16} aria-hidden="true"/>{busy?'Preparing logo…':logo?'Change logo':'Choose logo'}
         <input id={id} type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" aria-describedby={help}
           onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);}}/>
       </label>
       {logo&&<button type="button" disabled={busy} onClick={onRemove}>Remove logo</button>}
       <span role="status">{!logo&&src?'Default ARS logo':''}</span>
     </div>
   </div>
 </section>;
 return <div className="min-w-0">
   <label htmlFor={id} className="block text-sm font-semibold text-slate-800">Business logo</label>
   <p id={help} className="my-1 text-xs text-slate-600">PNG, JPG or WebP up to 5 MB. Used on invoices, receipts and reports.</p>
   <div className="grid min-w-0 gap-2">
    <input id={id} type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" aria-describedby={help}
     className="w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-xs file:mr-2 file:rounded file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:font-semibold file:text-white"
     onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);}}/>
    <div className="mt-1 flex flex-wrap min-w-0 items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
     {src&&<img src={src} alt="Company logo preview" className="h-12 w-16 shrink-0 object-contain"/>}
     <div className="min-w-0 flex-1 basis-48 break-words">
      <p className="text-sm font-bold text-slate-950">{name.trim()||'Your business name'}</p>
      <div className="mt-1 text-xs"><BusinessContacts address={address} phone={phone} email={email}/></div>
      <p role="status" className="text-xs text-slate-600">{busy?'Preparing logo…':logo&&!documentLogo('',logo)?'Upload a local image for reliable printing.':logo?'Save Company Profile to apply this logo.':!logo&&src?'Default ARS logo':''}</p>
     </div>
     {logo&&<button type="button" disabled={busy} className="shrink-0 rounded border px-2 py-2 text-xs font-semibold" onClick={onRemove}>Remove logo</button>}
    </div>
   </div>
 </div>;
}
