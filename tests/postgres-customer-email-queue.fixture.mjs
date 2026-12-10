// Executed inside the existing isolated PostgreSQL customer-profile CI suite.
// Only queue/consent SQL is real here; delivery and financial preparation are
// deliberately injected. No provider calls, no production credentials.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {customerEmailKinds} from '../backend/services/customerEmailPreferences.mjs';
import {holdCustomerRegistrationEmail,holdCustomerInvoiceEmail} from '../backend/services/customerEmailDelivery.mjs';
import {readCustomerDeliveryHistory} from '../backend/services/customerEmailStatus.mjs';
import {runCustomerEmailWorker,recoverInterruptedCustomerDelivery} from '../backend/services/customerEmailWorker.mjs';
export async function verifyCustomerEmailQueue(client,shopId,customerId){
 const url=new URL(process.env.DATABASE_URL||'postgresql://invalid/invalid');
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/hardware_pos_ci')throw Error('Isolated customer email CI database required.');
 const revision=randomUUID(),challenge=randomUUID(),email='shop@example.test';
 const args=[shopId,customerId,revision,email];
 const kinds=JSON.stringify(customerEmailKinds);
 const customer=(await client.query('SELECT created_at::text AS incarnation,email FROM customers WHERE shop_id=$1 AND id=$2',args.slice(0,2))).rows[0];
 assert.equal(customer.email,email);
 await client.query(`INSERT INTO ars_customer_email_preferences(shop_id,customer_id,customer_created_at,revision,email,enabled,kinds,overdue_days,evidence,actor)
 SELECT shop_id,id,created_at,$3,$4,true,$5::jsonb,30,'CI consent only','CI' FROM customers WHERE shop_id=$1 AND id=$2`,[...args,kinds]);
 assert.equal(await holdCustomerRegistrationEmail(client,{shopId,customerId}),false);
 await client.query(`INSERT INTO ars_customer_email_verification(shop_id,customer_id,customer_created_at,preference_revision,email,challenge_id,digest,expires_at,verified_at)
 SELECT shop_id,id,created_at,$3,$4,$5,NULL,NOW()+INTERVAL '10 minutes',NOW() FROM customers WHERE shop_id=$1 AND id=$2`,[...args,challenge]);
 assert.equal(await holdCustomerRegistrationEmail(client,{shopId,customerId}),true);
 assert.equal(await holdCustomerRegistrationEmail(client,{shopId,customerId}),false);
 assert.equal(await holdCustomerInvoiceEmail(client,{shopId,customerId,invoiceId:'missing-'+revision}),false);
 await client.query("UPDATE ars_customer_email_outbox SET created_at=NOW()-INTERVAL '1 day' WHERE shop_id=$1 AND customer_id=$2",[shopId,customerId]);
 // Synthetic source references exercise the real queue schema and consent
 // mapping only; they are not evidence of valid financial transactions.
 const ordinary=['invoice','payment-receipt','fifo-receipt','quotation','cheque-status','settled-account','invoice-cancellation','partial-return','refund-payment'];
 for(const kind of ordinary)await client.query(`INSERT INTO ars_customer_email_outbox(id,shop_id,customer_id,customer_created_at,preference_revision,recipient,kind,source_id)
 SELECT $5,shop_id,id,created_at,$3,$4,$6,$7 FROM customers WHERE shop_id=$1 AND id=$2`,[...args,randomUUID(),kind,'fixture-'+kind]);
 await client.query(`INSERT INTO ars_customer_email_reminders(shop_id,customer_id,customer_created_at,preference_revision,recipient,day,kind)
 SELECT shop_id,id,created_at,$3,$4,(NOW() AT TIME ZONE 'Asia/Colombo')::date,'due-reminder' FROM customers WHERE shop_id=$1 AND id=$2`,args);
 await client.query(`INSERT INTO ars_customer_email_statements(shop_id,customer_id,customer_created_at,preference_revision,recipient,month)
 SELECT shop_id,id,created_at,$3,$4,(date_trunc('month',NOW() AT TIME ZONE 'Asia/Colombo')-INTERVAL '1 month')::date FROM customers WHERE shop_id=$1 AND id=$2`,args);
 const history=()=>readCustomerDeliveryHistory(client,shopId,customerId);
 assert.equal((await history()).entries.length,12);
 assert.ok((await history()).entries.every(e=>e.status==='held'));
 assert.deepEqual((await readCustomerDeliveryHistory(client,shopId+'-other',customerId)).entries,[]);
 const sent=[];let inspectAllowed=false,submitAllowed=true,runtimeAllowed=true;
 const input={db:client,shop:{id:shopId},allowed:()=>runtimeAllowed,
  prepare:async j=>({job:j,recipient:j.recipient,transportSnapshot:{fixture:true},validateSource:async()=>true}),
  inspect:async()=>inspectAllowed,guard:{authorizeConsent:async()=>true,reserve:async()=>true},
  submit:async j=>{assert.equal(j.incarnation,customer.incarnation);assert.equal(j.recipient,email);sent.push(j.kind);return submitAllowed;}};
 assert.equal(await runCustomerEmailWorker(input),'retry');
 assert.equal(sent.length,0);
 assert.equal((await history()).entries.filter(e=>e.status==='retry').length,1);
 await client.query("UPDATE ars_customer_email_preflight SET next_attempt_at=NOW()-INTERVAL '1 minute' WHERE shop_id=$1",[shopId]);
 inspectAllowed=true;
 assert.equal(await runCustomerEmailWorker(input),'accepted');
 assert.equal(sent[0],'registration');
 for(let i=0;i<10;i++)assert.equal(await runCustomerEmailWorker(input),'accepted');
 // The final attempt is interrupted after the atomic intent insertion.
 input.submit=async j=>{sent.push(j.kind);runtimeAllowed=false;return false;};
 assert.equal(await runCustomerEmailWorker(input),'uncertain');
 assert.equal((await history()).entries.filter(e=>e.status==='submitting').length,1);
 runtimeAllowed=true;assert.equal(await recoverInterruptedCustomerDelivery(client,shopId),1);
 const complete=await history();
 assert.equal(complete.entries.filter(e=>e.status==='accepted').length,11);
 assert.equal(complete.entries.filter(e=>e.status==='uncertain').length,1);
 assert.equal(new Set(sent).size,12);assert.equal(sent.length,12);
 assert.equal(await runCustomerEmailWorker(input),'idle');
 // Revoking a revision prevents a new unattempted reference from admission.
 await client.query(`INSERT INTO ars_customer_email_outbox(id,shop_id,customer_id,customer_created_at,preference_revision,recipient,kind,source_id)
 SELECT $5,shop_id,id,created_at,$3,$4,'invoice','revoked-fixture' FROM customers WHERE shop_id=$1 AND id=$2`,[...args,randomUUID()]);
 await client.query('UPDATE ars_customer_email_preferences SET enabled=false WHERE shop_id=$1 AND customer_id=$2',[shopId,customerId]);
 assert.equal(await runCustomerEmailWorker(input),'idle');
 assert.equal((await history()).entries.filter(e=>e.status==='review-required').length,1);
 assert.equal(sent.length,12);
}
