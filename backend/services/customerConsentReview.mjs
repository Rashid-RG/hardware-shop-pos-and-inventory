// Read-only administration view. Never grants, provisions, verifies, or sends.
import {validNotificationEmail} from './businessEmail.mjs';
import {customerEmailKinds} from './customerEmailPreferences.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export const hostedCustomerKinds=Object.freeze({
 registration:['customer-registration'],invoice:['customer-invoice'],quotation:['customer-quotation'],'payment-receipt':['customer-payment-receipt','customer-fifo-receipt'],'cheque-status':['customer-cheque-status'],'upcoming-reminder':['customer-upcoming-reminder'],'due-reminder':['customer-due-reminder'],'overdue-reminder':['customer-overdue-reminder'],'settled-account':['customer-settled-account'],'monthly-statement':['customer-monthly-statement'],'sales-return':['customer-invoice-cancellation','customer-partial-return','customer-refund-payment']
});
const allKinds=Object.values(hostedCustomerKinds).flat();
export const validConsentReviewKind=k=>k===null||allKinds.includes(k);
const held=()=>({state:'held-for-review'});
export async function inspectCustomerConsentReview({db,shopId,customerId,revision,kind,client,binding,allowed,guard}){
 if(!id(shopId)||!id(customerId)||customerId==='cust-walkin'||!uuid(revision)||!validConsentReviewKind(kind)||!id(binding?.ownerId)||typeof allowed!=='function'||!allowed()||typeof guard?.authorizeConsent!=='function'||typeof client?.customerVerification!=='function'||typeof client?.customerFinancial!=='function')return held();
 const read=async()=>{
  const rows=(await db.query("SELECT p.email,p.revision,p.kinds,p.overdue_days,c.created_at::text AS incarnation,EXISTS(SELECT 1 FROM ars_customer_email_verification v WHERE v.shop_id=p.shop_id AND v.customer_id=p.customer_id AND v.customer_created_at=p.customer_created_at AND v.email=p.email AND v.preference_revision=p.revision AND v.verified_at IS NOT NULL) AS verified FROM customers c JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id AND p.customer_created_at=c.created_at AND p.email=c.email WHERE c.shop_id=$1 AND c.id=$2 AND p.revision=$3 AND p.enabled",[shopId,customerId,revision])).rows;
  return rows.length===1?rows[0]:null;
 };
 try{
  const r=await read();
  if(!r||r.revision!==revision||!validNotificationEmail(r.email)||!Array.isArray(r.kinds)||!r.kinds.length||new Set(r.kinds).size!==r.kinds.length||r.kinds.some(k=>!customerEmailKinds.includes(k))||![3,7,14,30].includes(r.overdue_days)||!allowed())return held();
  const requestedKinds=r.kinds.flatMap(k=>hostedCustomerKinds[k]);
  if(kind!==null&&!requestedKinds.includes(kind))return held();
  const fingerprint=JSON.stringify(r),current=async()=>allowed()&&JSON.stringify(await read())===fingerprint&&allowed();
  const scope={shopId,customerId,preferenceRevision:revision,recipient:r.email,incarnation:r.incarnation};
  const common={credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,customerEmail:r.email,stillCurrent:current};
  const mailbox=await client.customerVerification({...common,shopId,customerId,preferenceRevision:revision,operation:'inspect'});
  if(!await current())return held();
  const localVerified=r.verified===true&&await guard.authorizeConsent(scope)===true;
  let permission='not-checked';
  if(kind!==null){
   permission='not-confirmed';
   if(localVerified&&mailbox?.state==='authorized'&&mailbox.verified===true){
    const grant=await client.customerFinancial({...common,kind,operation:'inspect',body:{binding:{shopId,customerId,preferenceRevision:revision}},stillCurrent:async()=>await current()&&await guard.authorizeConsent(scope)===true&&await current()});
    if(grant?.state==='authorized'&&await guard.authorizeConsent(scope)===true)permission='authorized';
   }
  }
  if(!await current())return held();
  // This is a handoff for independent review, NOT an operator command.
  // Hosted owner revision must be looked up independently by the operator.
  return {state:'review',revision,localVerified,mailbox:mailbox?.state==='authorized'?(mailbox.verified===true?'verified':'awaiting-verification'):'not-confirmed',kind,permission,deliveryAvailable:false,reviewRequest:{schema:1,reviewed:false,ownerId:binding.ownerId,shopId,customerId,preferenceRevision:revision,email:r.email,requestedKinds,overdueDays:r.overdue_days}};
 }catch{return held();}
}
