// The managed relay is the verification authority. No locally generated OTP
// or local mailbox verification row is used to represent managed approval.
export async function runManagedCustomerVerification({db,shopId,customerId,revision,operation,challengeId,code,client,binding,allowed}){
 if(!['request','confirm'].includes(operation)||typeof allowed!=='function'||!allowed())return {state:'held-for-review'};
 const read=async()=>{
  const row=(await db.query("SELECT p.revision,p.email,c.created_at::text AS incarnation FROM customers c JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id AND p.customer_created_at=c.created_at AND p.email=c.email WHERE c.shop_id=$1 AND c.id=$2 AND p.revision=$3 AND p.enabled",[shopId,customerId,revision])).rows[0];
  return row||null;
 };
 const current=await read();
 if(!current||!allowed())return {state:'held-for-review'};
 const stillCurrent=async()=>{if(!allowed())return false;const row=await read();return !!row&&row.revision===current.revision&&row.email===current.email&&row.incarnation===current.incarnation;};
 const result=await client.customerVerification({credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,shopId,customerId,preferenceRevision:revision,customerEmail:current.email,operation,challengeId,code,stillCurrent});
 if(!await stillCurrent())return {state:'held-for-review'};
 // Managed verification is remote-only until a protected local attestation
 // and revocation synchronization are implemented. No financial job admission.
 if(result?.state==='verified'&&operation==='confirm'&&result.challengeId===challengeId)return {state:'verified'};
 if(operation==='request'&&['accepted','uncertain'].includes(result?.state)&&typeof result.challengeId==='string')return {state:result.state,challengeId:result.challengeId};
 return {state:result?.state==='not-confirmed'?'not-confirmed':'held-for-review'};
}
