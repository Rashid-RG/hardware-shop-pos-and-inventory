import {clearedCustomerChequeEvidence} from './clearedCustomerChequeEvidence.mjs';
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=160&&!/[\u0000-\u001f\u007f]/.test(v);
const validPaths={Received:[['Received']],Deposited:[['Received','Deposited']],Cleared:[['Received','Deposited','Cleared']],Bounced:[['Received','Deposited','Bounced']],Returned:[['Received','Returned'],['Received','Deposited','Returned']],Cancelled:[['Received','Cancelled']]};
// Delayed historical statuses stay held. Only the exact current event is eligible.
export async function readCustomerChequeEmailSource(c,j){
 const rows=(await c.query(`SELECT e.id,e.shop_id,q.customer_id,q.id AS cheque_id,q.status,e.next_status,e.effective_date::text AS day,q.received_date::text AS received_day,q.due_date::text AS due_day,q.amount,u.name AS customer_name,q.payment_id,
 CASE WHEN q.status='Cleared' THEN COALESCE((${clearedCustomerChequeEvidence}),false) AND NOT EXISTS(SELECT 1 FROM ars_financial_movements f WHERE f.shop_id=q.shop_id AND f.source_id=q.payment_id AND f.movement_kind='Invoice Refund') ELSE q.payment_id IS NULL AND NOT EXISTS(SELECT 1 FROM customer_credit_payments p WHERE p.shop_id=q.shop_id AND p.id='cpay-cheque-'||q.id) AND NOT EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=q.shop_id AND m.source_id='cpay-cheque-'||q.id AND m.movement_kind='Customer Collection') END AS evidence_ok
 FROM ars_customer_cheque_events e JOIN ars_customer_cheques q ON q.shop_id=e.shop_id AND q.id=e.cheque_id JOIN customers u ON u.shop_id=q.shop_id AND u.id=q.customer_id WHERE e.shop_id=$1 AND q.customer_id=$2 AND e.id=$3 AND e.next_status=q.status AND e.effective_date<=(NOW() AT TIME ZONE 'Asia/Colombo')::date`,[j.shop_id,j.customer_id,j.source_id])).rows;
 const r=rows.length===1?rows[0]:null,amount=Number(r?.amount);
 if(!r||r.id!==j.source_id||r.shop_id!==j.shop_id||r.customer_id!==j.customer_id||r.status!==r.next_status||!Object.hasOwn(validPaths,r.status)||r.evidence_ok!==true||!text(r.customer_name)||!text(r.cheque_id)||!day(r.day)||!day(r.received_day)||!day(r.due_day)||!Number.isSafeInteger(Math.round(amount*100))||Math.abs(amount*100-Math.round(amount*100))>0.00001||amount<=0||amount>9999999999.99)throw Error('Cheque email evidence requires review.');
 const history=(await c.query("SELECT id,previous_status,next_status,effective_date::text AS day FROM ars_customer_cheque_events WHERE shop_id=$1 AND cheque_id=$2",[j.shop_id,r.cheque_id])).rows;
 const valid=validPaths[r.status].some(path=>{
  if(history.length!==path.length)return false;
  let previous=null,priorDay=r.received_day;
  for(const status of path){
   const matches=history.filter(e=>e.next_status===status);
   const e=matches[0];
   if(matches.length!==1||e.previous_status!==previous||!day(e.day)||e.day<priorDay||(status==='Received'&&e.day!==r.received_day)||(status==='Deposited'&&e.day<r.due_day)||(status===r.status&&(e.id!==r.id||e.day!==r.day)))return false;
   previous=status;priorDay=e.day;
  }
  return true;
 });
 if(!valid)throw Error('Cheque email history requires review.');
 return {eventId:r.id,customerName:r.customer_name,status:r.status,date:r.day,amount,reference:r.cheque_id};
}
