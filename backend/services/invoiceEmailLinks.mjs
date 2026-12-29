// Installed TEST only. A contact save schedules a request, never a grant.
// No network or file I/O on the customer or checkout write path.
import {randomUUID} from 'node:crypto';
import {validNotificationEmail} from './businessEmail.mjs';

export async function scheduleInvoiceLink(db,{shopId,customerId,email,owner,actor}){
 if(!shopId||!customerId||customerId==='cust-walkin'||!validNotificationEmail(email)||!owner||!actor)return false;
 const result=await db.query(`INSERT INTO ars_customer_email_preferences AS p
 (shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,revision,evidence,actor,link_owner,link_state,link_next)
 SELECT c.shop_id,c.id,c.created_at,c.email,false,'[]',7,$4,'Awaiting invoice email confirmation',$5,$6,'queued',NOW()
 FROM customers c WHERE c.shop_id=$1 AND c.id=$2 AND c.email=$3
 AND EXISTS(SELECT 1 FROM ars_business_email_owner o WHERE o.id='owner' AND o.revision=$6 AND o.enabled
 AND o.transport='managed' AND o.user_id=$5 AND o.verified_at IS NOT NULL)
 FOR UPDATE OF c
 ON CONFLICT(shop_id,customer_id) DO UPDATE SET
 customer_created_at=excluded.customer_created_at,email=excluded.email,revision=excluded.revision,
 evidence=excluded.evidence,actor=excluded.actor,link_owner=excluded.link_owner,
 link_state='queued',link_challenge=NULL,link_started=NULL,link_next=NOW(),changed_at=NOW()
 WHERE NOT p.enabled AND p.link_state IS NULL AND p.email IS DISTINCT FROM excluded.email`,
 [shopId,customerId,email,randomUUID(),actor,owner]);
 return result.rowCount===1;
}

export async function retryInvoiceLink(db,{shopId,customerId,revision,owner}){
 const r=await db.query(`UPDATE ars_customer_email_preferences p SET link_state='queued',link_challenge=NULL,
 link_started=NULL,link_next=NOW() WHERE shop_id=$1 AND customer_id=$2 AND revision=$3 AND link_owner=$4
 AND NOT enabled AND link_state='expired' AND EXISTS(SELECT 1 FROM customers c WHERE c.id=p.customer_id
 AND c.shop_id=p.shop_id AND c.created_at=p.customer_created_at AND c.email=p.email)`,[shopId,customerId,revision,owner]);
 return r.rowCount===1;
}

// Limit each pass to one customer. Claim before contacting the relay, but
// release all database locks before waiting for any network response.
export async function processInvoiceLink({db,shopId,context,allowed}){
 const {guard,client,binding}=context;
 const owner=guard.installationRevision;
 if(!allowed()||!owner||!await context.current())return 'deferred';
 const row=(await db.query(`WITH due AS (
 SELECT p.revision FROM ars_customer_email_preferences p JOIN customers c ON c.shop_id=p.shop_id
 AND c.id=p.customer_id AND c.email=p.email AND c.created_at=p.customer_created_at
 WHERE p.shop_id=$1 AND p.customer_id<>'cust-walkin' AND NOT p.enabled AND p.link_owner=$2
 AND p.link_state IN ('queued','waiting') AND p.link_next<=NOW()
 ORDER BY p.link_next,p.revision LIMIT 1 FOR UPDATE OF p SKIP LOCKED)
 UPDATE ars_customer_email_preferences p SET link_next=NOW()+interval '60 seconds'
 FROM due WHERE p.revision=due.revision AND p.shop_id=$1 AND p.link_owner=$2
 RETURNING p.revision,p.customer_id,p.email,p.customer_created_at::text AS incarnation,p.link_challenge,p.link_state,
 p.link_started<NOW()-interval '11 minutes' AS elapsed`,[shopId,owner])).rows[0];
 if(!row)return 'idle';
 const {revision,email,customer_id:customerId,incarnation}=row;
 const scope={shopId,customerId,recipient:email,incarnation,preferenceRevision:revision};
 const challenge=row.link_challenge||randomUUID(),ids=[shopId,customerId,revision,owner,challenge];
 if(!validNotificationEmail(email)||!allowed())return 'deferred';
 if(!row.link_challenge){
  // Never recreate missing external evidence for a previously sent link.
  if(!await guard.retainChallenge(scope,challenge,true)||!allowed())return 'deferred';
  const start=await db.query(`UPDATE ars_customer_email_preferences SET link_challenge=$5,link_started=NOW()
   WHERE shop_id=$1 AND customer_id=$2 AND revision=$3 AND link_owner=$4 AND NOT enabled
   AND link_challenge IS NULL AND link_state='queued'`,ids);
  if(start.rowCount!==1)return 'deferred';
 }
 const matches=async(c,lock=false)=>(await c.query(`SELECT 1 FROM customers c JOIN ars_customer_email_preferences p
 ON p.shop_id=c.shop_id AND p.customer_id=c.id AND p.customer_created_at=c.created_at AND p.email=c.email
 WHERE c.shop_id=$1 AND c.id=$2 AND p.revision=$3 AND p.link_owner=$4 AND p.link_challenge=$5
 AND p.email=$6 AND c.created_at=$7::timestamptz AND NOT p.enabled AND p.link_state IN ('queued','waiting')`
 +(lock?' FOR UPDATE OF c,p':''),[...ids,email,incarnation])).rowCount===1;
 const stillCurrent=async()=>allowed()&&await context.current()&&await matches(db)&&
  await guard.authorizeChallenge(scope,challenge,true)&&allowed();
 if(!await stillCurrent())return 'deferred';
 const result=await client.customerVerification({credentialId:binding.credentialId,expectedEmail:binding.email,
  expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,shopId,customerId,
  preferenceRevision:revision,customerEmail:email,operation:row.link_state==='queued'?'invite':'check-link',
  invoiceConsent:true,challengeId:challenge,stillCurrent});
 if(result?.challengeId!==challenge||!await stillCurrent())return 'deferred';
 if(result.state==='waiting'){
  const state=row.link_state==='waiting'&&row.elapsed?'expired':'waiting';
  await db.query(`UPDATE ars_customer_email_preferences SET link_state=$6,
   link_started=CASE WHEN link_state='queued' THEN NOW() ELSE link_started END
   WHERE shop_id=$1 AND customer_id=$2 AND revision=$3 AND link_owner=$4 AND link_challenge=$5 AND NOT enabled`,[...ids,state]);
  return state;
 }
 if(result.state!=='verified')return 'deferred';
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  if(!allowed()||!await matches(c,true)||!await guard.attestVerifiedChallenge(scope,challenge,true)||
     !await guard.authorizeConsent(scope)||!allowed()){
   await c.query('ROLLBACK');return 'deferred';
  }
  await c.query(`WITH approved AS (
   UPDATE ars_customer_email_preferences SET enabled=true,kinds='["invoice"]',changed_at=NOW(),
   evidence='Customer confirmed invoice PDFs by email link',link_state='confirmed',link_next=NULL
   WHERE shop_id=$1 AND customer_id=$2 AND revision=$3 AND link_owner=$4 AND link_challenge=$5 RETURNING *)
   INSERT INTO ars_customer_email_preference_events(revision,shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,evidence,actor)
   SELECT revision,shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,evidence,actor FROM approved`,ids);
  await c.query(`INSERT INTO ars_customer_email_verification(shop_id,customer_id,customer_created_at,email,preference_revision,
    challenge_id,digest,expires_at,attempts,verified_at) VALUES($1,$2,$3,$4,$5,$6,NULL,NOW(),0,NOW())
   ON CONFLICT(shop_id,customer_id) DO UPDATE SET customer_created_at=excluded.customer_created_at,email=excluded.email,
    preference_revision=excluded.preference_revision,challenge_id=excluded.challenge_id,digest=NULL,requested_at=NOW(),
    expires_at=NOW(),attempts=0,verified_at=NOW()`,[shopId,customerId,incarnation,email,revision,challenge]);
  if(!allowed()||!await guard.authorizeConsent(scope)){await c.query('ROLLBACK');return 'deferred';}
  await c.query('COMMIT');
  return 'confirmed';
 }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
}
