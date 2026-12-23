// Local receipt projection only. Never expose recipients, job IDs or provider
// payloads. A prior installation's invoice still prevents a second submission.
export async function invoiceDeliveryStatus(db,shopId,invoiceId,activeSetupId){
 if(!shopId||!invoiceId)return 'unavailable';
 try{
  const {rows}=await db.query(`SELECT o.id,o.state AS queue_state,a.state AS attempt_state,
    f.next_attempt_at AS retry_at
   FROM ars_customer_email_outbox o
   LEFT JOIN ars_customer_email_attempts a ON a.job_id=o.id AND a.shop_id=o.shop_id
   LEFT JOIN ars_customer_email_preflight f ON f.job_id=o.id AND f.shop_id=o.shop_id
   WHERE o.shop_id=$1 AND o.kind='invoice' AND o.source_id=$2`,[shopId,invoiceId]);
  if(rows.length===0)return 'none';
  if(rows.length!==1)return 'unavailable';
  const job=rows[0];
  if(job.attempt_state==='accepted')return 'accepted';
  if(job.attempt_state==='submitting')return 'submitting';
  if(job.attempt_state!=null)return 'review';
  if(job.queue_state!=='held'||!activeSetupId||!job.id.startsWith('production:'+activeSetupId+':'))return 'paused';
  return job.retry_at!=null?'deferred':'queued';
 }catch{return 'unavailable';}
}
