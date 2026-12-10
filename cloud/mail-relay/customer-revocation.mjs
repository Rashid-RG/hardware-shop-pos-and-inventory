import {authorizeMailInstallation} from './delivery-ledger.mjs';
const keyValid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export async function customerConsentKey(b){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['ars-customer-consent-v1',b.shopId,b.customerId,b.preferenceRevision])))),x=>x.toString(16).padStart(2,'0')).join('');
}
export function validCustomerRevocation(body){
 return !!body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===1&&keyValid(body.consentKey);
}
export async function revokeCustomerConsent({db,token,body}){
 if(!validCustomerRevocation(body))return {state:'not-confirmed'};
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'unauthorized'};
 try{
  const now=Math.floor(Date.now()/1000);
  const row=await db.prepare("INSERT INTO mail_customer_revocations(owner_id,consent_key,revoked_at) SELECT o.owner_id,?,? FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision WHERE i.installation_id=? AND i.owner_id=? AND i.owner_revision=? AND i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND i.scope='notifications' AND o.enabled=1 AND o.verified=1 ON CONFLICT(owner_id,consent_key) DO UPDATE SET revoked_at=mail_customer_revocations.revoked_at RETURNING consent_key").bind(body.consentKey,now,auth.installationId,auth.ownerId,auth.revision,auth.credentialHash,now).first();
  return row?.consent_key===body.consentKey?{state:'revoked'}:{state:'not-confirmed'};
 }catch{return {state:'not-confirmed'};}
}
