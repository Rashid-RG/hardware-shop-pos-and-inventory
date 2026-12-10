// Staging-only notification and pre-provisioned verification handler. No public self-enrollment or password-reset endpoint.
// The server derives the recipient, renders approved templates and reserves
// the event before invoking the provider. Never log request bodies or tokens.
import {authorizeMailInstallation,reserveMailDelivery,settleMailDelivery} from './delivery-ledger.mjs';
import {requestMailVerification,confirmMailVerification} from './verification.mjs';
import {requestCustomerVerification,confirmCustomerVerification,validCustomerVerificationInput,inspectCustomerVerification} from './customer-verification.mjs';
import {submitCustomerFinancialNotification,inspectCustomerFinancialGrant} from './customer-financial-delivery.mjs';
import {revokeCustomerConsent,validCustomerRevocation} from './customer-revocation.mjs';
import {redeemMailEnrollmentInvite} from './enrollment.mjs';
import {rotateMailCredential} from './renewal.mjs';
import {deliverRecoveryCode,validRecoveryDelivery} from './recovery-delivery.mjs';
import {prepareManagedProviderRequest,submitManagedProviderMail} from './brevo-provider.mjs';
import {invoiceEmail,businessEventEmail,registrationEmail,dailyBusinessDigestEmail} from '../../backend/services/businessEmail.mjs';

const kinds=new Set(['registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary']);
const key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const short=(v,n=160)=>typeof v==='string'&&v.trim().length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v);
const money=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e12;
const date=v=>typeof v==='string'&&v.length<=35&&/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(v)&&Number.isFinite(Date.parse(v));
const day=v=>date(v)&&v.length===10&&new Date(v).toISOString().slice(0,10)===v;
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=1e9;
const only=(v,fields)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>fields.includes(k));
const optional=(v,check)=>v===undefined||check(v);
const invalid=()=>{throw Error('Invalid notification input.');};
export function renderManagedNotification(kind,input){
 if(kind==='registration-welcome'){
  if(!only(input,['name'])||!short(input.name))invalid();
  return {eventId:'welcome',rendered:registrationEmail({name:input.name,verified:true})};
 }
 if(kind==='invoice'){
  if(!only(input,['invoice','shopName','attachment'])||!short(input.shopName))invalid();
  const i=input.invoice;
  if(!only(i,['id','invoiceNumber','customerName','date','paymentMethod','total'])||!key(i.id)||!short(i.invoiceNumber,100)||!short(i.customerName)||!date(i.date)||!short(i.paymentMethod,80)||!money(i.total))invalid();
  // The local renderer supplies the immutable issued invoice PDF. No URLs,
  // arbitrary filenames or user-provided email content are accepted.
  if(!only(input.attachment,['content'])||typeof input.attachment.content!=='string')invalid();
  const rendered=invoiceEmail({invoice:i,shopName:input.shopName,copyType:'Duplicate Copy'});
  return {eventId:i.id,rendered:{...rendered,attachment:{name:i.invoiceNumber.replace(/[^A-Za-z0-9_-]/g,'_')+'.pdf',content:input.attachment.content}}};
 }
 if(['customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created'].includes(kind)){
  if(!only(input,['shopName','event'])||!short(input.shopName))invalid();
  const e=input.event;
  const supplierEvent=['supplier-payment','purchase-order-created'].includes(kind);
  const fields=['id','reference','date','amount',...(supplierEvent?['supplierName']:['customerName']),...(kind==='supplier-payment'?['method']:[]),...(kind==='customer-payment'?['method','invoiceNumber','balanceAfter']:kind==='partial-sales-return'?['invoiceNumber','receivableReduction']:[])];
  if(!only(e,fields)||!key(e.id)||!short(e.reference)||!short(supplierEvent?e.supplierName:e.customerName)||!date(e.date)||!money(e.amount)||!optional(e.invoiceNumber,v=>short(v,100)))invalid();
  if(kind==='supplier-payment'&&(e.amount<=0||!['Cash','Bank Transfer','Cheque'].includes(e.method)))invalid();
  if(kind==='customer-payment'&&(!short(e.method,80)||!optional(e.balanceAfter,money)))invalid();
  if(kind==='partial-sales-return'&&(!money(e.receivableReduction)||e.receivableReduction>e.amount))invalid();
  return {eventId:e.id,rendered:businessEventEmail({...e,kind},input.shopName)};
 }
 if(kind==='daily-summary'){
  if(!only(input,['shopId','shopName','digest'])||!key(input.shopId)||!short(input.shopName))invalid();
  const d=input.digest;
  if(!only(d,['salesDay','observedDay','invoices','cancelled','grossInvoiceValue','lowStockCount','lowStock','cheques','backupHealth','lastVerifiedAt'])||!day(d.salesDay)||!day(d.observedDay)||d.salesDay>=d.observedDay||!count(d.invoices)||!count(d.cancelled)||d.cancelled>d.invoices||!money(d.grossInvoiceValue)||!count(d.lowStockCount)||!Array.isArray(d.lowStock)||d.lowStock.length>100||d.lowStock.length>d.lowStockCount||!Array.isArray(d.cheques)||d.cheques.length>4||!short(d.backupHealth,80)||!(d.lastVerifiedAt===null||optional(d.lastVerifiedAt,date)))invalid();
  if(d.lowStock.some(x=>!only(x,['name','sku','quantity','reorderLevel'])||!short(x.name)||!short(x.sku,100)||!count(x.quantity)||!count(x.reorderLevel)))invalid();
  if(d.cheques.some(x=>!only(x,['direction','timing','count','amount'])||!['Incoming','Outgoing'].includes(x.direction)||!short(x.timing,40)||!count(x.count)||!money(x.amount)))invalid();
  return {eventId:input.shopId+':'+d.salesDay,rendered:dailyBusinessDigestEmail(d,input.shopName)};
 }
 invalid();
}

const response=(status,state)=>new Response(JSON.stringify({state}),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const maxBody=7*1024*1024;
async function readBoundedJson(request,limit){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('Invalid content type.');
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))throw Error('Body too large.');
 const reader=request.body?.getReader();
 if(!reader)throw Error('Missing body.');
 const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,body='';
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('Body too large.');}body+=decoder.decode(value,{stream:true});}
  return JSON.parse(body+decoder.decode());
 }finally{reader.releaseLock();}
}

// Explicit staging opt-in only. The limiter must be a trusted service
// binding, not a caller-controlled parameter. Provider secrets stay here.
// Authentication and reservation are local to the relay; no POS DB calls.
export async function handleManagedMail(request,env,{fetchImpl=globalThis.fetch}={}){
 if(env?.MAIL_RELAY_MODE!=='staging'||!env.DB||!env.MAIL_RATE_LIMIT||typeof env.BREVO_API_KEY!=='string'||!env.BREVO_API_KEY.trim()||typeof env.MAIL_SENDER!=='string'||!Number.isSafeInteger(Number(env.MAIL_GLOBAL_DAILY_LIMIT))||Number(env.MAIL_GLOBAL_DAILY_LIMIT)<1||Number(env.MAIL_GLOBAL_DAILY_LIMIT)>100000)return response(503,'unavailable');
 const url=new URL(request.url);
 const match=/^\/v1\/notifications\/([a-z-]+)$/.exec(url.pathname);
 const verification=url.pathname==='/v1/verification/request'?'request':url.pathname==='/v1/verification/confirm'?'confirm':null;
 const customerVerification=url.pathname==='/v1/customer-verification/request'?'request':url.pathname==='/v1/customer-verification/confirm'?'confirm':url.pathname==='/v1/customer-verification/status'?'status':null;
 const customerFinancial=/^\/v1\/customer-notifications\/(customer-invoice|customer-payment-receipt|customer-registration|customer-quotation|customer-cheque-status|customer-upcoming-reminder|customer-due-reminder|customer-overdue-reminder|customer-monthly-statement|customer-settled-account|customer-invoice-cancellation|customer-partial-return|customer-fifo-receipt|customer-refund-payment)$/.exec(url.pathname);
 const customerGrant=/^\/v1\/customer-notifications\/(customer-invoice|customer-payment-receipt|customer-registration|customer-quotation|customer-cheque-status|customer-upcoming-reminder|customer-due-reminder|customer-overdue-reminder|customer-monthly-statement|customer-settled-account|customer-invoice-cancellation|customer-partial-return|customer-fifo-receipt|customer-refund-payment)\/status$/.exec(url.pathname);
 const customerRevocation=url.pathname==='/v1/customer-consent/revoke';
 const statusOnly=url.pathname==='/v1/installation/status';
 const enrollment=url.pathname==='/v1/enrollment/redeem';
 const renewal=url.pathname==='/v1/installation/renew';
 const recoveryDelivery=url.pathname==='/v1/recovery/deliver';
 if(url.protocol!=='https:'||url.search||(!customerRevocation&&!customerGrant&&!customerFinancial&&!customerVerification&&!recoveryDelivery&&!renewal&&!enrollment&&!statusOnly&&!verification&&(!match||!kinds.has(match[1]))))return response(404,'unavailable');
 if(request.method!=='POST')return response(405,'unavailable');
 const kind=enrollment?'enrollment':verification?'owner-verification':(customerRevocation||customerGrant||customerFinancial||customerVerification||statusOnly||renewal||recoveryDelivery)?'invoice':match[1],token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')||'')?.[1];
 if(!token)return response(401,'unauthorized');
 // First rate limit per network identity, then per authenticated owner.
 // CF-Connecting-IP must be supplied by the trusted hosting platform.
 try{
  const ip=request.headers.get('cf-connecting-ip');
  if(!ip||ip.length>64||!(await env.MAIL_RATE_LIMIT.limit({key:'ip:'+ip})).success)return response(429,'unavailable');
 }catch{return response(503,'unavailable');}
 if(enrollment){
  let body;
  try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-confirmed');}
  if(!only(body,['bootstrapToken'])||Object.keys(body).length!==1)return response(400,'not-confirmed');
  const result=await redeemMailEnrollmentInvite(env.DB,{invite:token,bootstrapToken:body.bootstrapToken});
  if(result.state!=='enrolled')return response(409,'not-confirmed');
  return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }
 const authorization=await authorizeMailInstallation(env.DB,token,kind)||(statusOnly?await authorizeMailInstallation(env.DB,token,'owner-verification'):null);
 if(!authorization)return response(401,'unauthorized');
 try{if(!(await env.MAIL_RATE_LIMIT.limit({key:'owner:'+authorization.ownerId})).success)return response(429,'unavailable');}catch{return response(503,'unavailable');}
 // Withdrawals remain available even when customer sending is disabled.
 if(customerRevocation){
  let body;try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-confirmed');}
  if(!validCustomerRevocation(body))return response(400,'not-confirmed');
  const result=await revokeCustomerConsent({db:env.DB,token,body});
  return response(result.state==='revoked'?200:result.state==='unauthorized'?401:409,result.state);
 }
 if(customerGrant){
  if(customerGrant[1]==='customer-refund-payment'&&env.MAIL_CUSTOMER_REFUND_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1]==='customer-fifo-receipt'&&env.MAIL_CUSTOMER_FIFO_ENABLED!=='true')return response(503,'unavailable');
  if(['customer-invoice-cancellation','customer-partial-return'].includes(customerGrant[1])&&env.MAIL_CUSTOMER_RETURN_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1]==='customer-settled-account'&&env.MAIL_CUSTOMER_SETTLEMENT_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1]==='customer-monthly-statement'&&env.MAIL_CUSTOMER_STATEMENT_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1].endsWith('-reminder')&&env.MAIL_CUSTOMER_REMINDER_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1]==='customer-cheque-status'&&env.MAIL_CUSTOMER_CHEQUE_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1]==='customer-quotation'&&env.MAIL_CUSTOMER_QUOTATION_ENABLED!=='true')return response(503,'unavailable');
  if(customerGrant[1]==='customer-registration'&&env.MAIL_CUSTOMER_REGISTRATION_ENABLED!=='true')return response(503,'unavailable');
  if(env.MAIL_CUSTOMER_FINANCIAL_ENABLED!=='true')return response(503,'unavailable');
  let binding;try{binding=await readBoundedJson(request,4096);}catch{return response(400,'not-submitted');}
  const result=await inspectCustomerFinancialGrant({db:env.DB,token,kind:customerGrant[1],binding});
  return response(result.state==='authorized'?200:result.state==='unauthorized'?401:409,result.state);
 }
 if(customerFinancial){
  if(customerFinancial[1]==='customer-refund-payment'&&env.MAIL_CUSTOMER_REFUND_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1]==='customer-fifo-receipt'&&env.MAIL_CUSTOMER_FIFO_ENABLED!=='true')return response(503,'unavailable');
  if(['customer-invoice-cancellation','customer-partial-return'].includes(customerFinancial[1])&&env.MAIL_CUSTOMER_RETURN_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1]==='customer-settled-account'&&env.MAIL_CUSTOMER_SETTLEMENT_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1]==='customer-monthly-statement'&&env.MAIL_CUSTOMER_STATEMENT_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1].endsWith('-reminder')&&env.MAIL_CUSTOMER_REMINDER_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1]==='customer-cheque-status'&&env.MAIL_CUSTOMER_CHEQUE_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1]==='customer-quotation'&&env.MAIL_CUSTOMER_QUOTATION_ENABLED!=='true')return response(503,'unavailable');
  if(customerFinancial[1]==='customer-registration'&&env.MAIL_CUSTOMER_REGISTRATION_ENABLED!=='true')return response(503,'unavailable');
  if(env.MAIL_CUSTOMER_FINANCIAL_ENABLED!=='true')return response(503,'unavailable');
  let body;try{body=await readBoundedJson(request,['customer-invoice','customer-quotation','customer-monthly-statement'].includes(customerFinancial[1])?maxBody:128*1024);}catch{return response(400,'not-submitted');}
  const result=await submitCustomerFinancialNotification({db:env.DB,token,kind:customerFinancial[1],body,apiKey:env.BREVO_API_KEY,sender:env.MAIL_SENDER,globalDailyLimit:Number(env.MAIL_GLOBAL_DAILY_LIMIT),fetchImpl});
  return response(result.state==='accepted'?200:result.state==='uncertain'?202:result.state==='not-submitted'?400:result.state==='unauthorized'?401:409,result.state);
 }
 if(customerVerification){
  if(env.MAIL_CUSTOMER_VERIFICATION_ENABLED!=='true')return response(503,'unavailable');
  let body;try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-submitted');}
  if(!validCustomerVerificationInput(body,customerVerification==='confirm')||typeof body.addressProof!=='string')return response(400,'not-submitted');
  const args={db:env.DB,token,body,secret:env.MAIL_CUSTOMER_VERIFICATION_SECRET,apiKey:env.BREVO_API_KEY,sender:env.MAIL_SENDER,globalDailyLimit:Number(env.MAIL_GLOBAL_DAILY_LIMIT),fetchImpl};
  const result=customerVerification==='status'?await inspectCustomerVerification(args):customerVerification==='request'?await requestCustomerVerification(args):await confirmCustomerVerification(args);
  return new Response(JSON.stringify(result),{status:['accepted','verified','authorized'].includes(result.state)?200:result.state==='uncertain'?202:409,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }
 if(recoveryDelivery){
  if(env.MAIL_RECOVERY_DELIVERY_ENABLED!=='true')return response(503,'unavailable');
  let body;try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-submitted');}
  if(!validRecoveryDelivery(body))return response(400,'not-submitted');
  const result=await deliverRecoveryCode({db:env.DB,token,body,apiKey:env.BREVO_API_KEY,sender:env.MAIL_SENDER,globalDailyLimit:Number(env.MAIL_GLOBAL_DAILY_LIMIT),fetchImpl});
  return response(result.state==='accepted'?200:result.state==='uncertain'?202:result.state==='unauthorized'?401:409,result.state);
 }
 if(renewal){
  if(env.MAIL_RENEWAL_ENABLED!=='true')return response(503,'unavailable');
  let body;try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-confirmed');}
  if(!only(body,['nextToken'])||Object.keys(body).length!==1)return response(400,'not-confirmed');
  const result=await rotateMailCredential(env.DB,{currentToken:token,nextToken:body.nextToken});
  return response(result.state==='rotated'?200:409,result.state);
 }
 if(statusOnly){
  let body;try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-submitted');}
  if(!only(body,[])||Object.keys(body).length)return response(400,'not-submitted');
  return new Response(JSON.stringify({state:'authorized',ownerId:authorization.ownerId,installationId:authorization.installationId,email:authorization.recipient,revision:authorization.revision,expiresAt:authorization.expiresAt,scope:authorization.kind==='owner-verification'?'verification':'notifications'}),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }
 if(verification){
  if(typeof env.MAIL_VERIFICATION_SECRET!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(env.MAIL_VERIFICATION_SECRET))return response(503,'unavailable');
  let body;
  try{body=await readBoundedJson(request,4096);}catch{return response(400,'not-submitted');}
  if(verification==='request'){
   if(!only(body,[])||Object.keys(body).length)return response(400,'not-submitted');
   const result=await requestMailVerification({db:env.DB,token,secret:env.MAIL_VERIFICATION_SECRET,apiKey:env.BREVO_API_KEY,sender:env.MAIL_SENDER,globalDailyLimit:Number(env.MAIL_GLOBAL_DAILY_LIMIT),fetchImpl});
   if(!result.challengeId)return response(result.state==='unauthorized'?401:409,result.state);
   return new Response(JSON.stringify(result),{status:result.state==='accepted'?200:202,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(!only(body,['challengeId','code','nextToken']))return response(400,'not-confirmed');
  const result=await confirmMailVerification({db:env.DB,token,secret:env.MAIL_VERIFICATION_SECRET,challengeId:body.challengeId,code:body.code,nextToken:body.nextToken});
  return response(result.state==='verified'?200:409,result.state);
 }
 let message;
 try{
  message=renderManagedNotification(kind,await readBoundedJson(request,kind==='invoice'?maxBody:128*1024));
  prepareManagedProviderRequest({authorizedRecipient:authorization.recipient,sender:env.MAIL_SENDER,kind,rendered:message.rendered});
 }catch{return response(400,'not-submitted');}
 let reservation=null;
 const result=await submitManagedProviderMail({apiKey:env.BREVO_API_KEY,sender:env.MAIL_SENDER,authorizedRecipient:authorization.recipient,kind,rendered:message.rendered,fetchImpl,reserve:async()=>{
  reservation=await reserveMailDelivery(env.DB,authorization,message.eventId,Number(env.MAIL_GLOBAL_DAILY_LIMIT));
  return !!reservation;
 }});
 if(!reservation)return response(409,'held-for-review');
 const state=result.state==='accepted'?'accepted':'uncertain';
 if(!await settleMailDelivery(env.DB,reservation,state))return response(202,'held-for-review');
 return response(state==='accepted'?200:202,state);
}
export default {fetch:handleManagedMail};
