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
 html:'<!doctype html><html lang="en"><body style="font:16px/1.6 Arial;color:#10253e"><main style="max-width:500px;margin:auto;padding:24px"><strong>ARS Distributors</strong><h1>Invoice emails</h1><p>'+intro+'</p><p><a style="display:inline-block;padding:12px 18px;background:#10544b;color:white;border-radius:8px" href="'+url+'">Review and confirm invoice emails</a></p><p>'+footer+'</p></main></body></html>'};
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
   headers['Content-Security-Policy']="default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
   return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Confirm invoice emails | ARS Distributors</title>
<style nonce="${nonce}">body{background:#edf4f5;color:#10253e;font:17px/1.5 system-ui;margin:0}main{margin:12vh auto;background:white;border-radius:16px;padding:32px;max-width:420px}h1{font-size:26px}button{font:inherit;font-weight:600;background:#10544b;color:white;padding:14px 20px;border:none;border-radius:8px;cursor:pointer}button:disabled{opacity:.65}</style>
<main><strong>ARS Distributors</strong><h1>Invoice emails</h1><p id="status" role="status">Confirm to receive future invoice PDFs at the address that received this link. If you did not request this, close this page.</p>
<button hidden>Confirm invoice emails</button><noscript>Enable JavaScript and reopen the email link to confirm.</noscript></main>
<script nonce="${nonce}">
const value=location.hash.slice(1),button=document.querySelector('button'),message=document.querySelector('#status');
history.replaceState(null,'',location.pathname);
if(!value)message.textContent='Open the link in your email to confirm.';
else button.hidden=false;
button.onclick=async()=>{
 button.disabled=true;
 try{
  const result=await fetch(location.pathname,{method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({value})});
  if(result.status===204)message.textContent='Thank you. Your email is confirmed for future invoices. You can close this page.';
  else if(result.status===409)message.textContent='This link expired, was already used, or is no longer valid. Contact the shop if you need another link.';
  else throw Error();
  button.hidden=true;
 }catch{button.disabled=false;message.textContent='Could not check your confirmation. Please try again.';}
};
</script></html>`,{headers});
  }
  if(request.method!=='POST'||request.headers.get('origin')!==origin)return reject(403);
  const body=await readJson(request,256);
  if(typeof body?.value!=='string'||Object.keys(body).length!==1)return reject();
  return reject(await confirm(env.DB,env.MAIL_CUSTOMER_VERIFICATION_SECRET,body.value)?204:409);
 }catch{return reject(400);}
}
