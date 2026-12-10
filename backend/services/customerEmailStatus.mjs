// Shop/customer scoped read-only status. No email bodies, addresses, or OTPs
// are returned. Provider acceptance is not evidence of inbox delivery.
import {customerEmailQueueSource} from './customerEmailQueueSource.mjs';
const known=['held','retry','submitting','accepted','uncertain','cancelled','review-required'];
export async function readCustomerDeliveryHistory(db,shopId,customerId){
 if(typeof shopId!=='string'||!shopId||typeof customerId!=='string'||!customerId||customerId==='cust-walkin')throw Error('Named customer required.');
 const result=await db.query("SELECT o.kind,o.created_at::text AS created_at,a.finished_at::text AS finished_at,f.next_attempt_at::text AS next_attempt_at,CASE WHEN a.state IS NOT NULL THEN a.state WHEN o.state='cancelled' THEN 'cancelled' WHEN p.revision IS NULL OR v.preference_revision IS NULL THEN 'review-required' WHEN f.next_attempt_at>NOW() THEN 'retry' ELSE 'held' END AS status FROM "+customerEmailQueueSource+" o JOIN customers c ON c.shop_id=o.shop_id AND c.id=o.customer_id AND c.created_at=o.customer_created_at LEFT JOIN ars_customer_email_attempts a ON a.job_id=o.id AND a.shop_id=o.shop_id LEFT JOIN ars_customer_email_preflight f ON f.job_id=o.id AND f.shop_id=o.shop_id LEFT JOIN ars_customer_email_preferences p ON p.shop_id=o.shop_id AND p.customer_id=o.customer_id AND p.customer_created_at=o.customer_created_at AND p.email=o.recipient AND p.email=c.email AND p.revision=o.preference_revision AND p.enabled AND p.kinds ? CASE WHEN o.kind='fifo-receipt' THEN 'payment-receipt' WHEN o.kind IN ('invoice-cancellation','partial-return','refund-payment') THEN 'sales-return' ELSE o.kind END LEFT JOIN ars_customer_email_verification v ON v.shop_id=o.shop_id AND v.customer_id=o.customer_id AND v.customer_created_at=o.customer_created_at AND v.email=o.recipient AND v.preference_revision=p.revision AND v.verified_at IS NOT NULL WHERE o.shop_id=$1 AND o.customer_id=$2 ORDER BY o.created_at DESC,o.id DESC LIMIT 50",[shopId,customerId]);
 return {entries:result.rows.map(x=>({kind:x.kind,status:known.includes(x.status)?x.status:'review-required',createdAt:x.created_at,finishedAt:x.finished_at||null,nextAttemptAt:x.status==='retry'?x.next_attempt_at||null:null})),limit:50,deliveryAvailable:false};
}
// Startup reconciliation only. Never create or recreate external evidence.
// Retain shop completion only after successful recovery in the current process.
export function createCustomerRecoveryStage({allowed,shops,openGuard,recover}){
 if([allowed,shops,openGuard,recover].some(x=>typeof x!=='function'))throw Error('Protected customer recovery dependencies required.');
 const completed=new Set();let busy=false;
 return async()=>{
  if(busy||!allowed())return 'paused';busy=true;
  try{
   const guard=await openGuard();
   if(!guard||!allowed())return 'paused';
   const ids=await shops();
   if(!Array.isArray(ids))return 'paused';
   for(const shopId of new Set(ids)){
    if(!allowed())return 'paused';
    if(typeof shopId!=='string'||!shopId||completed.has(shopId))continue;
    await recover(shopId);
    if(!allowed())return 'paused';
    completed.add(shopId);
   }
   return 'reconciled';
  }finally{busy=false;}
 };
}
