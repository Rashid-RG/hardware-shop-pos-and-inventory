import React,{useEffect,useLayoutEffect,useState} from 'react';

type Props={scope:string;setup:boolean;busy:boolean;hasPassword:boolean;submit:(otp:string,seed?:string)=>void};
export function RegisteredRecovery({scope,setup,busy,hasPassword,submit}:Props){
 const [seed,setSeed]=useState(''),[otp,setOtp]=useState(''),[consent,setConsent]=useState(false);
 const reset=()=>{setOtp('');setSeed('');setConsent(false);};
 useLayoutEffect(()=>{reset();},[scope,setup]);
 useEffect(()=>{
  if(!seed&&!otp)return;
  const timer=setTimeout(reset,seed?180000:60000);
  return ()=>clearTimeout(timer);
 },[seed,!!otp]);
 function generate(){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  setSeed(Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>alphabet[v&31]).join(''));
 }
 const button='rounded-lg bg-slate-800 text-white px-3 py-2 font-semibold disabled:opacity-40';
 return <section className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2 text-sm">
  <h4 className="font-semibold">{setup?'Set up phone recovery on this PC':'Recover my existing business'} · TEST</h4>
  {setup?<><p>Set this up once while your original backup is working. Keep your offline keys. One registration is allowed per registered owner.</p>
   <label className="block"><input type="checkbox" disabled={busy} checked={consent} onChange={e=>{reset();setConsent(e.target.checked);}}/> I agree to store an encrypted copy of the backup keys that the recovery service can unlock.</label>
   {!seed?<button type="button" className={button} disabled={!consent||busy} onClick={generate}>Show authenticator setup key</button>:
    <><p>Add a time-based entry in your phone authenticator using this private setup key. Keep the entry on your phone. Never share the key.</p>
     <code className="block break-all select-all">{seed}</code></>}
  </>:<p>Use the phone you set up on the original PC. Enter this PC’s administrator password above and choose the original Google Drive account when prompted. ARS will only look for backups. Live data will stay unchanged.</p>}
  {(!setup||seed)&&<>
   <label className="block">Six-digit authenticator code<input type="password" autoComplete="off" inputMode="numeric" maxLength={6} disabled={busy} className="block mt-1 rounded border px-3 py-2" value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g,''))}/></label>
   <button type="button" className={button} disabled={busy||!hasPassword||otp.length!==6||(setup&&!consent)}
    onClick={()=>{submit(otp,setup?seed:undefined);reset();}}>{setup?'Confirm phone recovery':'Find backups with my phone'}</button>
   {setup&&<button type="button" className="ml-3 underline" disabled={busy} onClick={reset}>Cancel setup</button>}
  </>}
 </section>;
}
