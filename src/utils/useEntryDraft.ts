import {useLayoutEffect,useRef,useState} from 'react';

// Session-only allowlists: no DOM scraping, passwords, permission grants,
// bank details, salary, OTP, payment requests, attachments or form submission.
const fields = {
 customer:['custName','custEmail','custPhone','custAddress'],
 staff:['empName','empEmail','empPhone'],
 supplier:['supName','supCompany','supPhone','supEmail','supAddress'],
 account:['name','email']
} as const;
type Kind=keyof typeof fields;
export function entryCopy(kind:Kind,data:Record<string,string>){
 const result:Record<string,string>={};
 for(const k of fields[kind]){
  if(typeof data[k]!=='string'||data[k].length>10000)throw Error('Invalid contact draft');
  result[k]=data[k];
 }
 return result;
}
export function useEntryDraft(kind:Kind,owner:string|undefined,shop:string|undefined,role:string,open:boolean,data:Record<string,string>,restore:(copy:Record<string,string>)=>void){
 const key=owner&&shop&&role?JSON.stringify(['ars-entry-v1',kind,owner,shop,role]):'';
 const opened=useRef('');
 const [status,setStatus]=useState('');
 const snapshot=JSON.stringify(data);
 useLayoutEffect(()=>{
  if(!open){opened.current='';setStatus('');return;}
  if(!key){setStatus('Session copy unavailable');return;}
  try{
   const copy=entryCopy(kind,JSON.parse(snapshot));
   const dirty=Object.values(copy).some(Boolean);
   if(opened.current!==key){
    opened.current=key;
    const raw=sessionStorage.getItem(key);
    if(raw&&!dirty){
     const previous=entryCopy(kind,JSON.parse(raw));
     if(Object.values(previous).some(Boolean)){
      restore(previous);
      setStatus('Contact draft restored. Check for an existing record before submitting.');
      return;
     }
    }
   }
   if(dirty)sessionStorage.setItem(key,JSON.stringify(copy));
   else sessionStorage.removeItem(key);
   setStatus(dirty?'Contact details saved in this tab only':'');
  }catch{setStatus('Contact details not saved. Keep this form open.');}
 },[open,key,snapshot]);
 function clear(){try{if(key)sessionStorage.removeItem(key);}catch{setStatus('Could not remove session copy.');}}
 return {status,clear};
}
