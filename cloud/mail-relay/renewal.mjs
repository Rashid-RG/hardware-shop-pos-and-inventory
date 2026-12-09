// Internal staging renewal primitive. The caller must authenticate the
// original installation and retain its successor token before requesting
// rotation. An expired/revoked token cannot be renewed. No owner, device,
// event identity or delivery ledger changes are made.
import {hashInstallationCredential} from './delivery-ledger.mjs';
const canonical=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(v);
const nowSeconds=()=>Math.floor(Date.now()/1000);
export async function rotateMailCredential(db,{currentToken,nextToken}={}){
 if(!canonical(currentToken)||!canonical(nextToken)||currentToken===nextToken)return {state:'not-confirmed'};
 try{
  const oldHash=await hashInstallationCredential(currentToken),nextHash=await hashInstallationCredential(nextToken),now=nowSeconds();
  // A single atomic update checks current authority and the final seven-day
  // renewal window. A unique hash collision leaves the old credential intact.
  const row=await db.prepare("UPDATE mail_installations SET credential_hash=?,expires_at=? WHERE credential_hash=? AND scope='notifications' AND revoked=0 AND expires_at>? AND expires_at<=? AND EXISTS(SELECT 1 FROM mail_owners o WHERE o.owner_id=mail_installations.owner_id AND o.revision=mail_installations.owner_revision AND o.enabled=1 AND o.verified=1) RETURNING installation_id").bind(nextHash,now+2592000,oldHash,now,now+604800).first();
  return row?{state:'rotated'}:{state:'not-confirmed'};
 }catch{return {state:'not-confirmed'};}
}
