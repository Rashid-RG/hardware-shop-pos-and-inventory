// Local read only. The owner's existing notification transport is independent
// of the new customer relay. Never change it or reuse its credentials.
export async function readProductionInvoiceOwner(db,scope,account){
 const {originalOwnerRevision,ownerTransport}=scope;
 if(!['managed','smtp'].includes(ownerTransport)||!originalOwnerRevision)return null;
 const args=[originalOwnerRevision,ownerTransport];
 let session='';
 if(account!==undefined){
  if(!account?.id||!account.email||!account.passwordHash)return null;
  args.push(account.id,account.email,account.passwordHash);
  session=' AND u.id=$3 AND u.email=$4 AND u.password_hash=$5';
 }
 const result=await db.query(`SELECT o.revision,o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o
  JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin'
  WHERE o.id='owner' AND o.enabled AND o.verified_at IS NOT NULL AND o.revision=$1 AND o.transport=$2`+session,args);
 return result.rows.length===1?result.rows[0]:null;
}
