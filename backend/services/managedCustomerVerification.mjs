// A remote success is not enough to authorize local financial email.
// Require an independently retained, unexpired challenge from this installation.
// Never store an OTP, nor provision missing external evidence from a backup.
import {customerEmailHeldStaging,holdCustomerRegistrationEmail} from './customerEmailDelivery.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const held=()=>({state:'held-for-review'});
export async function runManagedCustomerVerification({db,shopId,customerId,revision,operation,challengeId,code,client,binding,allowed,guard,invoiceOnly=false}){
 if(!['request','confirm'].includes(operation)||!uuid(revision)||typeof allowed!=='function'||!allowed()||!guard||['retainChallenge','authorizeChallenge','attestVerifiedChallenge','authorizeConsent'].some(k=>typeof guard[k]!=='function'))return held();
 const read=async(c=db,lock=false)=>{
  const row=(await c.query("SELECT p.revision,p.email,c.created_at::text AS incarnation,p.kinds,(length(btrim(p.evidence))>0) AS consent FROM customers c JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id AND p.customer_created_at=c.created_at AND p.email=c.email WHERE c.shop_id=$1 AND c.id=$2 AND p.revision=$3 AND p.enabled"+(lock?" FOR UPDATE OF c,p":""),[shopId,customerId,revision])).rows[0];
  if(invoiceOnly&&(!row?.consent||!Array.isArray(row.kinds)||!row.kinds.includes('invoice')))return null;
  return row||null;
 };
 const current=await read();
 if(!current||!allowed())return held();
 const scope={shopId,customerId,preferenceRevision:revision,recipient:current.email,incarnation:current.incarnation};
 const matches=row=>!!row&&row.revision===current.revision&&row.email===current.email&&row.incarnation===current.incarnation;
 const stillCurrent=async()=>allowed()&&matches(await read())&&allowed()&&(operation!=='confirm'||await guard.authorizeChallenge(scope,challengeId)===true);
 if(operation==='confirm'&&(!uuid(challengeId)||!await stillCurrent()))return held();
 const result=await client.customerVerification({credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,shopId,customerId,preferenceRevision:revision,customerEmail:current.email,invoiceConsent:invoiceOnly,operation,challengeId,code,stillCurrent});
 if(!await stillCurrent())return held();
 if(operation==='request'&&['accepted','uncertain'].includes(result?.state)&&uuid(result.challengeId)){
  if(!await guard.retainChallenge(scope,result.challengeId)||!await stillCurrent())return held();
  return {state:result.state,challengeId:result.challengeId};
 }
 if(operation==='confirm'&&result?.state==='verified'&&result.challengeId===challengeId){
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   if(!allowed()||!matches(await read(c,true))||!await guard.authorizeChallenge(scope,challengeId)||!await guard.attestVerifiedChallenge(scope,challengeId)||!await guard.authorizeConsent(scope)||!allowed()){
    await c.query('ROLLBACK');return held();
   }
   // A verified row is a local queue-admission hint, not permission to send.
   // The worker must independently authorize retained consent and remote grant.
   await c.query("INSERT INTO ars_customer_email_verification(shop_id,customer_id,customer_created_at,email,preference_revision,challenge_id,digest,expires_at,attempts,verified_at) VALUES($1,$2,$3::timestamptz,$4,$5,$6,NULL,NOW(),0,NOW()) ON CONFLICT(shop_id,customer_id) DO UPDATE SET customer_created_at=EXCLUDED.customer_created_at,email=EXCLUDED.email,preference_revision=EXCLUDED.preference_revision,challenge_id=EXCLUDED.challenge_id,digest=NULL,requested_at=NOW(),expires_at=NOW(),attempts=0,verified_at=NOW()",[shopId,customerId,current.incarnation,current.email,revision,challengeId]);
   if(customerEmailHeldStaging())await holdCustomerRegistrationEmail(c,{shopId,customerId});
   if(!allowed()||!await guard.authorizeConsent(scope)){await c.query('ROLLBACK');return held();}
   await c.query('COMMIT');
   return {state:'verified'};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }
 return result?.state==='not-confirmed'?{state:'not-confirmed'}:held();
}
