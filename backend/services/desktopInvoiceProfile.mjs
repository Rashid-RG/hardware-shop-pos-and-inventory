// Resolve once at startup. A TEST build must never select production from
// environment variables, even when an operator copies the entire configuration.
import {workersOrigin} from '../../cloud/production/boundary.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export function desktopInvoiceProfile(build,env){
 if(build&&Object.hasOwn(build,"arsWindowsServiceReview"))return null;
 if(build?.arsWindowsTestMailProtocol||build?.arsWindowsInvoiceProtocol!=='production-invoices-v1'||
    env.ARS_PRODUCTION_INVOICES_ENABLED!=='true')return null;
 const ownerTransport=env.ARS_INVOICE_OWNER_TRANSPORT??'managed';
 if(!['managed','smtp'].includes(ownerTransport))return null;
 const setupId=env.ARS_INVOICE_SETUP_ID,originalOwnerRevision=env.ARS_INVOICE_OWNER_REVISION;
 const activatedAt=Number(env.ARS_INVOICE_ACTIVATED_AT);
 if(!uuid(setupId)||!uuid(originalOwnerRevision)||setupId===originalOwnerRevision||
    !Number.isSafeInteger(activatedAt)||activatedAt<=0||activatedAt>Date.now()||
    String(activatedAt)!==env.ARS_INVOICE_ACTIVATED_AT)return null;
 let origin;
 try{origin=workersOrigin('customer-invoices',build.arsProductionWorkersSubdomain);}
 catch{return null;}
 const notificationId=ownerTransport==='managed'&&env.ARS_PRODUCTION_OWNER_NOTIFICATIONS_ENABLED==='true'&&
  uuid(env.ARS_OWNER_NOTIFICATION_ID)&&![setupId,originalOwnerRevision].includes(env.ARS_OWNER_NOTIFICATION_ID)
  ?env.ARS_OWNER_NOTIFICATION_ID:null;
 const allowed=()=> (!notificationId||(env.ARS_PRODUCTION_OWNER_NOTIFICATIONS_ENABLED==='true'&&
  env.ARS_OWNER_NOTIFICATION_ID===notificationId))&&env.ARS_PRODUCTION_INVOICES_ENABLED==='true'&&env.ARS_LISTEN_HOST==='127.0.0.1'&&
  !env.ARS_MANAGED_MAIL_ORIGIN&&env.ARS_MANAGED_MAIL_STAGING!=='true'&&
  env.ARS_CUSTOMER_EMAIL_HELD_STAGING!=='true'&&env.ARS_ACCOUNT_BROKER_ORIGIN!==origin&&
  (env.ARS_INVOICE_OWNER_TRANSPORT??'managed')===ownerTransport&&
  env.ARS_INVOICE_SETUP_ID===setupId&&env.ARS_INVOICE_OWNER_REVISION===originalOwnerRevision&&
  env.ARS_INVOICE_ACTIVATED_AT===String(activatedAt);
 if(!allowed())return null;
 const scope=Object.freeze({mode:'production-invoices',enabled:true,testDeliveryDisabled:true,ownerTransport,setupId,originalOwnerRevision,activatedAt});
 function matches(binding,guard){
  return allowed()&&binding?.ownerId==='self_'+setupId&&binding.installationId===setupId&&
   binding.credentialId===setupId&&binding.ownerRevision===originalOwnerRevision&&guard?.installationRevision===setupId;
 }
 return Object.freeze({scope,origin,allowed,matches,notificationId});
}
