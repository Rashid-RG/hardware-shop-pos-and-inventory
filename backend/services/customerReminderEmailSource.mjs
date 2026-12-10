import {planCustomerReminders} from './customerEmailReminders.mjs';
import {reminderKinds} from './customerEmailQueueSource.mjs';
// Called inside the same repeatable-read transaction as the held-job binding.
// Read live aging on each admission; never trust an amount from a queue row.
export async function readCustomerReminderEmailSource(c,j,readAging){
 if(typeof readAging!=='function'||!reminderKinds.includes(j.kind))throw Error('Trusted reminder aging required.');
 const rows=(await c.query(`SELECT c.name,p.kinds,p.overdue_days FROM customers c JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id AND p.customer_created_at=c.created_at AND p.email=c.email AND p.enabled JOIN ars_customer_email_verification v ON v.shop_id=p.shop_id AND v.customer_id=p.customer_id AND v.customer_created_at=p.customer_created_at AND v.preference_revision=p.revision AND v.email=p.email AND v.verified_at IS NOT NULL WHERE c.shop_id=$1 AND c.id=$2 AND p.revision=$3 AND c.email=$4 AND c.created_at=$5::timestamptz AND p.kinds ? $6`,[j.shop_id,j.customer_id,j.preference_revision,j.recipient,j.incarnation,j.kind])).rows;
 const p=rows.length===1?rows[0]:null;
 if(!p||typeof p.name!=='string'||!p.name.trim()||p.name.length>160)throw Error('Reminder consent unavailable.');
 const aging=await readAging(c,j.shop_id);
 if(aging?.asOf!==j.source_id)throw Error('Reminder date no longer current.');
 const history=(await c.query("SELECT customer_id AS \"customerId\",kind,day::text FROM ars_customer_email_reminders WHERE shop_id=$1 AND customer_id=$2 AND day>=$3::date-30 AND day<$3::date",[j.shop_id,j.customer_id,j.source_id])).rows;
 const plans=planCustomerReminders(aging,[{customerId:j.customer_id,enabled:true,verified:true,kinds:p.kinds,overdueDays:p.overdue_days}],history);
 const plan=plans.length===1?plans[0]:null;
 if(!plan||plan.kind!==j.kind)throw Error('Reminder no longer eligible.');
 return {customerName:p.name,kind:plan.kind,day:plan.day,accountBalance:plan.accountBalance,reminderAmount:plan.reminderAmount,billCount:plan.billCount};
}
