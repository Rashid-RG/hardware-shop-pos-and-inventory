import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import QRCode from 'qrcode';

function AuthenticatorKey({seed,scope,production}:{seed:string;scope:string;production:boolean}){
 const canvas=useRef<HTMLCanvasElement>(null);
 const [manual,setManual]=useState(false);
 const [failed,setFailed]=useState(false);
 useLayoutEffect(()=>{
  const node=canvas.current;
  if(!node)return;
  // Local canvas only. Never send the enrollment URI to an image service.
  const issuer=production?'ARS%20Distributors':'ARS%20TEST';
  const uri='otpauth://totp/'+issuer+':Recovery%20'+encodeURIComponent(scope.slice(0,8))+
    '?secret='+seed+'&issuer='+issuer+'&algorithm=SHA1&digits=6&period=30';
  try{
   QRCode.toCanvas(node,uri,{margin:4,scale:4},(err:unknown)=>{if(err)setFailed(true);else node.style.height='auto';});
  }catch{setFailed(true);}
  return ()=>{node.width=0;};
 },[seed,scope,production]);
 return <div className="space-y-2 print:hidden">
  {!failed&&<p>In Google Authenticator, tap + and scan this QR code. Keep the entry on your phone.</p>}
  <canvas hidden={failed} ref={canvas} className="max-w-full rounded-lg" role="img" aria-label="Private authenticator setup QR code"/>
  <p className="text-xs">Keep this private. Setup closes after three minutes.</p>
  {failed||manual?<div>
   <p>Choose Enter a setup key, name it {production?'ARS Distributors':'ARS TEST'} and select Time based.</p>
   <code className="block break-all select-all">{seed}</code>
   {!failed&&<button type="button" className="underline" onClick={()=>setManual(false)}>Hide setup key</button>}
  </div>:<button type="button" className="underline" onClick={()=>setManual(true)}>Enter the key manually</button>}
 </div>;
}

type Props={production?:boolean;scope:string;setup:boolean;busy:boolean;hasPassword:boolean;submit:(otp:string,seed?:string)=>void;cancel?:()=>void};
export function RegisteredRecovery({scope,setup,busy,hasPassword,submit,cancel,production=false}:Props){
 const [seed,setSeed]=useState(''),[otp,setOtp]=useState(''),[consent,setConsent]=useState(false);
 const [expired,setExpired]=useState(false);
 const reset=()=>{setOtp('');setSeed('');setConsent(false);setExpired(false);};
 useLayoutEffect(()=>{reset();},[scope,setup,production]);
 const timingCode=!seed&&!!otp;
 useEffect(()=>{
  if(!seed&&!timingCode)return;
  const timer=setTimeout(()=>{reset();setExpired(true);if(seed)cancel?.();},seed?180000:60000);
  return ()=>clearTimeout(timer);
 },[seed,timingCode,cancel]);
 function generate(){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  setSeed(Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>alphabet[v&31]).join(''));
 }
 const button='rounded-lg bg-[#182a45] text-white px-3 py-2 font-semibold disabled:opacity-40';
 return <section className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2 text-sm">
  <h4 className="font-semibold">{setup?'Set up phone recovery on this PC':'Recover my existing business'}{production?'':' · TEST'}</h4>
  <p>Use your phone for recovery only. Daily sign-in and billing stay unchanged. Finding a backup does not replace your records.</p>
  {expired&&<p role="status">The code timed out. Enter a fresh code.</p>}
  {setup?<><p>Use this once on the original PC after a verified backup. Keep both original keys offline.</p>
   <label className="block"><input type="checkbox" disabled={busy} checked={consent} onChange={e=>{reset();setConsent(e.target.checked);}}/> I agree to store an encrypted copy of the backup keys that the recovery service can unlock.</label>
   {!seed?<button type="button" className={button} disabled={!consent||busy} onClick={generate}>Show QR code</button>:
    <AuthenticatorKey production={production} seed={seed} scope={scope}/>}
  </>:<p>Use your registered phone and this PC’s administrator password. Choose your original Google Drive account if prompted. ARS will only look for backups.</p>}
  {(!setup||seed)&&<>
   <label className="block">Six-digit authenticator code<input type="password" autoComplete="off" inputMode="numeric" maxLength={6} disabled={busy} className="block mt-1 w-full max-w-xs rounded border px-3 py-2" value={otp} onChange={e=>{setExpired(false);setOtp(e.target.value.replace(/\D/g,''));}}/></label>
   {!hasPassword&&<p className="text-xs">Enter your administrator password above to continue.</p>}
   <button type="button" className={button} disabled={busy||!hasPassword||otp.length!==6||(setup&&!consent)}
    onClick={()=>{submit(otp,setup?seed:undefined);reset();}}>{setup?'Confirm phone recovery':'Find backups with my phone'}</button>
  </>}
  {setup&&<button type="button" className="ml-3 underline" disabled={busy} onClick={()=>{reset();cancel?.();}}>Cancel setup</button>}
 </section>;
}
