import {notificationsConfigured} from './owner-notifications.mjs';
import {handleInvoiceService} from '../mail-relay/worker.mjs';
import {bound,configured,unavailable} from './boundary.mjs';
const role='customer-invoices';
const routes=new Set([
 '/v1/owner-signup/request','/v1/owner-signup/confirm','/v1/owner-signup/status',
 '/v1/owner-signup/renew','/v1/owner-signup/invoice-review',
 '/v1/installation/status','/v1/installation/renew',
 '/v1/invoice-mailbox/request','/v1/invoice-mailbox/confirm',
 '/v1/customer-verification/status','/v1/customer-consent/revoke',
 '/v1/customer-notifications/customer-invoice/status','/v1/customer-notifications/customer-invoice'
]);
export async function dispatchInvoice(request,env,fetchImpl){
 try{
  const url=new URL(request.url);
  if(!configured(env,role)||url.origin!==env.PUBLIC_ORIGIN||request.method!=='POST'||url.search||
     (!routes.has(url.pathname)&&!(notificationsConfigured(env)&&
       (url.pathname==='/v1/owner-signup/notifications'||/^\/v1\/notifications\/(invoice|customer-payment|invoice-refund|partial-sales-return|supplier-payment|purchase-order-created|daily-summary)$/.test(url.pathname))))||env.MAIL_RELAY_MODE!=='production-invoices'||
     env.MAIL_TRUSTED_INVOICE_OWNER!==undefined||env.MAIL_REVIEWED_MOVE_ENABLED==='true'||
     !env.MAIL_SYSTEM_SENDER||!env.MAIL_BUSINESS_SENDER||
     !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]+$/.test(env.APPROVED_OWNER_EMAIL||'')||
     !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(env.APPROVED_SETUP_ID||''))return unavailable();
  return await handleInvoiceService(request,env,fetchImpl,()=>bound(env,role));
 }catch{return unavailable();}
}
export default {fetch:(request,env)=>dispatchInvoice(request,env,globalThis.fetch)};
