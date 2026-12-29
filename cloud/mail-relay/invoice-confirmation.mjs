import {businessEmailLogos} from '../../backend/services/businessEmail.mjs';
// Only the public TEST relay serves this page. The URL fragment stays in
// the browser until an explicit confirmation. GET cannot change consent.
export const confirmationPath='/confirm-invoices';
const origin='https://ars-mail-relay-staging.e2145286.workers.dev';
export const linkEnabled=env=>env.MAIL_RELAY_MODE==='staging'&&env.MAIL_INVOICE_LINKS_ENABLED==='true'&&
 env.MAIL_INVOICE_REVIEW_ENABLED==='true'&&env.MAIL_CUSTOMER_VERIFICATION_ENABLED==='true'&&
 env.MAIL_INVOICE_MAILBOX_ENABLED==='true'&&env.MAIL_CUSTOMER_FINANCIAL_ENABLED==='true';
export function invitation(challenge,key){
 const url=origin+confirmationPath+'#'+challenge+'.'+key;
 const subject='ARS Distributors | Confirm invoice emails';
 const intro='Would you like to receive future invoice PDFs from ARS Distributors at this email address?';
 const footer='The link expires in 10 minutes. If you did not request this, ignore this message. No payment or password is required.';
 return {subject,text:[intro,'Review and confirm invoice emails',url,footer].join('\n\n'),
 html:`<!doctype html><html lang="en"><head><meta name="color-scheme" content="light dark"><meta name="viewport" content="width=device-width, initial-scale=1"><style>@media(prefers-color-scheme:dark){.card{background:#132942!important;color:#f4f7fc!important}.foot{color:#c4d1e3!important}}</style></head>
<body style="margin:0;background:#eef2f8;font:16px/1.55 Arial,sans-serif;color:#152d48;padding:18px">
<main class="card" style="max-width:520px;margin:auto;background:white;border-radius:18px;overflow:hidden">
<div style="background:#102745;color:white;padding:22px;border-bottom:4px solid #fbbf24"><img src="${businessEmailLogos.ars}" alt="ARS" width="54" style="vertical-align:middle;background:white;border-radius:10px;margin-right:12px"><strong>ARS Distributors</strong></div>
<div style="padding:24px"><h1 style="font-size:24px;line-height:1.25;margin:0">Your invoices by email</h1><p>${intro}</p>
<p style="margin:24px 0"><a style="display:inline-block;padding:14px 18px;background:#fbbf24;color:#102745;text-decoration:none;font-weight:bold;border-radius:10px" href="${url}">Review and confirm invoice emails</a></p>
<p>Tap Confirm on the next screen to finish.</p><p class="foot" style="font-size:14px;color:#52617a">${footer}</p>
<div class="foot" style="border-top:1px solid #dde4ed;padding-top:16px;font-size:12px;color:#52617a">Powered by RS Nextward</div></div></main></body></html>`};
}
export async function confirmationPage(request,env,readJson,confirm){
 const url=new URL(request.url);
 const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
 const reject=(status=400)=>new Response(null,{status,headers});
 if(!linkEnabled(env)||url.origin!==origin||url.search)return reject(404);
 try{
  const ip=request.headers.get('cf-connecting-ip');
  if(!ip||ip.length>64||!(await env.MAIL_RATE_LIMIT.limit({key:'confirm:'+ip})).success)return reject(429);
  if(request.method==='GET'){
   const nonce=crypto.randomUUID().replaceAll('-','');
   headers['Content-Type']='text/html; charset=utf-8';
   headers['Content-Security-Policy']="default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; img-src "+businessEmailLogos.ars+"; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
   return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Confirm invoice emails | ARS Distributors</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:18px;background:linear-gradient(155deg,#0d213c 43%,#173e62);color:#10253e;font:16px/1.55 system-ui,sans-serif}
main{text-align:center;width:min(100%,430px);background:#fff;border-top:5px solid #fbbf24;border-radius:22px;padding:clamp(20px,6vw,36px);box-shadow:0 22px 62px #05101f60}
header{display:flex;justify-content:center;align-items:center;gap:10px}img{background:white;border-radius:9px}
h1{font-size:25px;line-height:1.2;margin:18px 0 0}p,footer{color:#50627a}footer{font-size:12px;margin-top:24px}
svg{display:block;margin:24px auto 0;padding:16px;background:#fff4ce;border-radius:50%;color:#745000}
button{background:#ffbf22;color:#10253e;border:none;padding:16px;border-radius:12px;width:100%;font:inherit;font-weight:700;cursor:pointer}
button:active{transform:scale(.98)}button:disabled{opacity:.8;cursor:wait}
#tick,.done #letter{display:none}.done #tick{display:block}.done svg{color:#087951;background:#dbf9ea}
@media(prefers-reduced-motion:no-preference){.done svg,main{animation:enter .38s ease-out}button{transition:transform .15s}button:disabled{animation:pulse 1s ease-in-out infinite alternate}@keyframes pulse{to{opacity:.55}}@keyframes enter{from{opacity:0;transform:translateY(8px) scale(.95)}}}
@media(prefers-color-scheme:dark){main{background:#152c47;color:white}p,footer{color:#d4e0ef}}
</style>
<main><header><img width="46" height="46" alt="ARS" referrerpolicy="no-referrer" src="${businessEmailLogos.ars}"><strong>ARS Distributors</strong></header>
<svg width="80" height="80" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><path id="letter" d="M5 10H43V38H5Z M5 11L24 26L43 11"/><path id="tick" d="M8 23L19 34L40 12"/></svg>
<h1>Invoice emails</h1><p id="status" role="status">Receive future invoice PDFs at the address that received this link. If you did not request this, close this page.</p>
<button hidden>Confirm invoice emails</button><noscript>Enable JavaScript and reopen the email link to confirm.</noscript><footer>Powered by RS Nextward</footer></main>
<script nonce="${nonce}">
const value=location.hash.slice(1),button=document.querySelector('button'),message=document.querySelector('#status');
history.replaceState(null,'',location.pathname);
if(!value)message.textContent='Open the link in your email to confirm.';
else button.hidden=false;
button.onclick=async()=>{
 if(button.disabled||button.hidden)return;
 button.disabled=true;button.textContent='Confirming…';
 try{
  const result=await fetch(location.pathname,{method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({value})});
  if(result.status===204){document.querySelector('main').classList.add('done');document.querySelector('h1').textContent='Email confirmed';message.textContent='Thank you. Your email is confirmed for future invoices. You can close this page.';}
  else if(result.status===409)message.textContent='This link expired, was already used, or is no longer valid. Contact the shop if you need another link.';
  else throw Error();
  button.hidden=true;
 }catch{button.disabled=false;button.textContent='Try again';message.textContent='Could not check your confirmation. Please try again.';}
};
</script></html>`,{headers});
  }
  if(request.method!=='POST'||request.headers.get('origin')!==origin)return reject(403);
  const body=await readJson(request,256);
  if(typeof body?.value!=='string'||Object.keys(body).length!==1)return reject();
  return reject(await confirm(env.DB,env.MAIL_CUSTOMER_VERIFICATION_SECRET,body.value)?204:409);
 }catch{return reject(400);}
}
