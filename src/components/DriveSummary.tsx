import React,{useEffect,useState} from 'react';
import {driveLabel} from '../utils/driveStatus.mjs';

// Background checks use local information only. Never authorize, upload,
// change a schedule, or start a recovery in response to login or reconnect.
export function DriveSummary({token,open}:{token:string;open:()=>void}){
 const [label,setLabel]=useState('Checking saved connection…');
 useEffect(()=>{
  const controller=new AbortController();
  setLabel("Checking saved connection…");
  let checking=false;
  async function check(){
   if(checking||document.hidden)return;
   checking=true;
   try{
    const r=await fetch('/api/backup/cloud-readiness',{signal:controller.signal,headers:{Authorization:'Bearer '+token},cache:'no-store'});
    if(!r.ok)throw Error();
    const data=await r.json();
    if(!controller.signal.aborted)setLabel(driveLabel(data));
   }catch{if(!controller.signal.aborted)setLabel('Status unavailable');}
   finally{checking=false;}
  }
  void check();
  const timer=window.setInterval(check,300000);
  window.addEventListener('online',check);
  document.addEventListener('visibilitychange',check);
  return ()=>{controller.abort();clearInterval(timer);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);};
 },[token]);
 return <button type="button" className="mr-auto text-xs text-slate-600 hover:underline" onClick={open}>Google Drive: {label}</button>;
}
