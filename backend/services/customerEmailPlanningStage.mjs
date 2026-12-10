// Held-only scheduler. No provider, credentials, or submission worker.
export function createCustomerEmailPlanningStage({allowed,shops,readDay,planReminders,nextStatement,planStatement}){
 if([allowed,shops,readDay,planReminders,nextStatement,planStatement].some(x=>typeof x!=='function'))throw Error('Protected customer planning dependencies required.');
 let busy=false,index=0;const progress=new Map();
 return async()=>{
  if(busy||!allowed())return 'paused';
  busy=true;
  try{
   const day=await readDay();
   if(!allowed()||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)return 'paused';
   const ids=await shops();
   if(!Array.isArray(ids)||!allowed())return 'paused';
   const list=[...new Set(ids.filter(id=>typeof id==='string'&&id))].sort();
   for(const id of progress.keys())if(!list.includes(id))progress.delete(id);
   if(!list.length)return 'idle';
   const shopId=list[index%list.length];index=(index+1)%list.length;
   let p=progress.get(shopId);
   if(!p||p.day!==day){p={day,reminders:false,cursor:null,done:false};progress.set(shopId,p);}
   if(!p.reminders){
    if(!allowed())return 'paused';
    await planReminders(shopId,allowed);
    if(!allowed())return 'paused';
    p.reminders=true;
   }
   if(p.done)return 'idle';
   const id=await nextStatement(shopId,p.cursor,day);
   if(!allowed())return 'paused';
   if(id===null){p.done=true;return 'planned';}
   if(typeof id!=='string'||!id||id===p.cursor||id==='cust-walkin')throw Error('Invalid statement planning cursor.');
   // Move past an unreconciled customer so one account cannot starve others.
   // The next business day retries the unresolved account.
   try{await planStatement(shopId,id,allowed);}
   catch{if(!allowed())return 'paused';p.cursor=id;return 'review-required';}
   if(!allowed())return 'paused';
   p.cursor=id;return 'planned';
  }finally{busy=false;}
 };
}
export async function nextHeldStatementCustomer(db,shopId,cursor,day){
 const r=await db.query("SELECT p.customer_id FROM ars_customer_email_preferences p JOIN customers c ON c.shop_id=p.shop_id AND c.id=p.customer_id AND c.created_at=p.customer_created_at AND c.email=p.email JOIN ars_customer_email_verification v ON v.shop_id=p.shop_id AND v.customer_id=p.customer_id AND v.customer_created_at=p.customer_created_at AND v.email=p.email AND v.preference_revision=p.revision AND v.verified_at IS NOT NULL WHERE p.shop_id=$1 AND p.enabled AND p.kinds ? 'monthly-statement' AND p.customer_id<>'cust-walkin' AND ($2::text IS NULL OR p.customer_id>$2) AND $3::date=(NOW() AT TIME ZONE 'Asia/Colombo')::date AND NOT EXISTS(SELECT 1 FROM ars_customer_email_statements o WHERE o.shop_id=p.shop_id AND o.customer_id=p.customer_id AND o.month=(date_trunc('month',$3::date)-INTERVAL '1 month')::date) ORDER BY p.customer_id LIMIT 1",[shopId,cursor,day]);
 return r.rows[0]?.customer_id??null;
}
