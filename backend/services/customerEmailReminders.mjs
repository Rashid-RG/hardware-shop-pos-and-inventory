// Held customer reminder planning. No network or live scheduling.
import {validNotificationEmail} from './businessEmail.mjs';
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const days=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
const cents=v=>typeof v==='number'&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<0.00001&&v>=0?Math.round(v*100):null;
const kinds=['upcoming-reminder','due-reminder','overdue-reminder'];
const intervals=[3,7,14,30];
// Use only the existing reconciled aging snapshot; all sums in integer cents.
// Conservatively suppress the whole account while any cheque is pending.
export function planCustomerReminders(aging,preferences,history=[]){
 if(!day(aging?.asOf)||!Array.isArray(aging.customers)||!Array.isArray(aging.invoices))throw Error('Invalid receivable snapshot.');
 const plans=[];
 for(const p of preferences){
  if(!p||!p.enabled||!p.verified||!Array.isArray(p.kinds)||!intervals.includes(p.overdueDays)||!p.customerId||p.customerId==='cust-walkin')continue;
  const accounts=aging.customers.filter(a=>a.id===p.customerId);
  if(accounts.length!==1||preferences.filter(x=>x?.customerId===p.customerId).length!==1)continue;
  const account=accounts[0];
  if(!account||account.requires_review!==false||account.difference!==0||account.unallocated_payments!==0||account.pending_cheques!==0)continue;
  const balance=cents(account.recorded_balance),invoiceBalance=cents(account.invoice_balance),historicalBalance=cents(account.historical_balance);
  if(balance===null||balance<=0||invoiceBalance===null||historicalBalance===null||!Number.isSafeInteger(invoiceBalance+historicalBalance)||balance!==invoiceBalance+historicalBalance)continue;
  const rows=aging.invoices.filter(i=>i.customer_id===p.customerId);
  const invalid=rows.some(i=>i.bucket==='Review'||i.return_requires_review!==false||i.pending_cheques!==0||cents(i.outstanding)===null||cents(i.total)===null||cents(i.paid)===null||cents(i.return_reduction)===null||cents(i.total)-cents(i.paid)-cents(i.return_reduction)!==cents(i.outstanding)||!['Sale','Historical'].includes(i.source));
  const sumSource=source=>rows.filter(i=>i.source===source).reduce((n,i)=>n+BigInt(cents(i.outstanding)??0),0n);
  if(invalid||sumSource('Sale')!==BigInt(invoiceBalance)||sumSource('Historical')!==BigInt(historicalBalance)||new Set(rows.map(i=>JSON.stringify([i.source,i.id]))).size!==rows.length)continue;
  const matches=rows.filter(i=>cents(i.outstanding)>0&&day(i.due_date));
  // One notice per customer per day, most urgent eligible category first.
  if(history.some(h=>h.customerId===p.customerId&&h.day===aging.asOf))continue;
  for(const kind of ['overdue-reminder','due-reminder','upcoming-reminder']){
   if(!p.kinds.includes(kind))continue;
   if(kind==='overdue-reminder'&&history.some(h=>h.customerId===p.customerId&&h.kind===kind&&day(h.day)&&days(aging.asOf,h.day)>=0&&days(aging.asOf,h.day)<p.overdueDays))continue;
   const selected=matches.filter(i=>{const d=days(i.due_date,aging.asOf);return kind==='overdue-reminder'?d<0:kind==='due-reminder'?d===0:d===3;});
   if(!selected.length)continue;
   const amount=selected.reduce((n,i)=>n+cents(i.outstanding),0);
   if(!Number.isSafeInteger(amount)||amount<=0||amount>balance)continue;
   plans.push({customerId:p.customerId,kind,day:aging.asOf,accountBalance:balance/100,reminderAmount:amount/100,billCount:selected.length});
   break;
  }
 }
 return plans;
}
export async function initCustomerEmailReminders(db){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_customer_email_reminders(
 shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,customer_created_at TIMESTAMPTZ NOT NULL,
 preference_revision UUID NOT NULL,recipient TEXT NOT NULL,day DATE NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('upcoming-reminder','due-reminder','overdue-reminder')),
 state TEXT NOT NULL DEFAULT 'held' CHECK(state IN ('held','cancelled')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,customer_id,day));`);
}
// Held planning only. Caller supplies trusted receivableAging and optional lifecycle guard.
// No persisted amounts or PDF.
export async function prepareHeldCustomerReminders(db,shopId,readAging,allowed=()=>true){
 if(!shopId||typeof readAging!=='function')throw Error('Trusted reminder preparation required.');
 if(typeof allowed!=='function'||!allowed())throw Error('Customer reminder planning paused.');
 const c=await db.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['customer-email-reminder',shopId])]);
  const aging=await readAging(c,shopId);
  const rows=(await c.query(`SELECT p.customer_id,p.customer_created_at::text AS incarnation,p.revision,p.email,p.kinds,p.overdue_days
 FROM ars_customer_email_preferences p JOIN customers c ON c.shop_id=p.shop_id AND c.id=p.customer_id AND c.created_at=p.customer_created_at AND c.email=p.email
 JOIN ars_customer_email_verification v ON v.shop_id=p.shop_id AND v.customer_id=p.customer_id AND v.customer_created_at=p.customer_created_at AND v.email=p.email AND v.preference_revision=p.revision AND v.verified_at IS NOT NULL
 WHERE p.shop_id=$1 AND p.enabled FOR SHARE OF c,p,v`,[shopId])).rows.filter(x=>validNotificationEmail(x.email)&&!/[\x00-\x1f\x7f]/.test(x.email));
  const prefs=rows.map(x=>({customerId:x.customer_id,enabled:true,verified:true,kinds:x.kinds,overdueDays:x.overdue_days}));
  const history=(await c.query("SELECT customer_id AS \"customerId\",kind,day::text FROM ars_customer_email_reminders WHERE shop_id=$1 AND day>=$2::date-30 AND day<=$2::date",[shopId,aging.asOf])).rows;
  // Reevaluate today's existing jobs without suppressing them on account of their own identity.
  const eligible=planCustomerReminders(aging,prefs,history.filter(h=>h.day!==aging.asOf));
  const eligibleKeys=new Set(eligible.map(p=>p.customerId+':'+p.kind));
  const held=(await c.query("SELECT customer_id,kind,day::text,preference_revision,recipient FROM ars_customer_email_reminders WHERE shop_id=$1 AND state='held' FOR UPDATE",[shopId])).rows;
  for(const h of held){
   if(!allowed())throw Error('Customer reminder planning paused.');
   const p=rows.find(x=>x.customer_id===h.customer_id);
   if(h.day!==aging.asOf||!p||p.revision!==h.preference_revision||p.email!==h.recipient||!eligibleKeys.has(h.customer_id+':'+h.kind))
    await c.query("UPDATE ars_customer_email_reminders SET state='cancelled' WHERE shop_id=$1 AND customer_id=$2 AND day=$3::date AND state='held'",[shopId,h.customer_id,h.day]);
  }
  const plans=planCustomerReminders(aging,prefs,history);
  let inserted=0;
  for(const p of plans){
   if(!allowed())throw Error('Customer reminder planning paused.');
   const binding=rows.find(x=>x.customer_id===p.customerId);
   const result=await c.query(`INSERT INTO ars_customer_email_reminders(shop_id,customer_id,customer_created_at,preference_revision,recipient,day,kind)
   VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[shopId,p.customerId,binding.incarnation,binding.revision,binding.email,p.day,p.kind]);
   inserted+=result.rowCount||0;
  }
  if(!allowed())throw Error('Customer reminder planning paused.');
  await c.query('COMMIT');return {day:aging.asOf,inserted,deliveryAvailable:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
