import {registeredTestEnabled,productionPhoneEnabled} from './registered-recovery.mjs';
import {normalizedEmail,secretValid,sha256} from './google-identity.mjs';

export const deviceTestEnabled=env=>registeredTestEnabled(env)&&env.DEVICE_AUTOMATION_TEST==='true';
export const deviceAutomationEnabled=env=>deviceTestEnabled(env)||
 (productionPhoneEnabled(env)&&env.DEVICE_AUTOMATION_ENABLED==='true');
const day=86400;
export async function renewTestDevice(b,{env,one,now,idOk}){
 if(!deviceAutomationEnabled(env)||Object.keys(b).sort().join(',')!=='deviceId,deviceVerifier,email,expiresAt,ownerId'||
   !idOk(b.deviceId)||!secretValid(b.deviceVerifier)||typeof b.ownerId!=='string'||!Number.isSafeInteger(b.expiresAt))
  throw Error('Invalid renewal');
 const hash=await sha256(b.deviceVerifier),email=normalizedEmail(b.email),at=now();
 if(b.expiresAt<=at||b.expiresAt>at+7*day)throw Error('Outside renewal period');
 const scoped=` JOIN business_owners o
  ON o.owner_id=d.owner_id AND o.revision=d.owner_revision
  JOIN test_renewal_permits p ON p.device_id=d.device_id AND p.owner_id=d.owner_id AND p.owner_revision=d.owner_revision
  WHERE d.device_id=? AND d.credential_hash=? AND d.owner_id=? AND o.email=?
  AND d.revoked_at IS NULL AND o.enabled=1 AND p.disabled=0 AND d.expires_at>?
  AND p.valid_until<=d.authorized_at+15552000`;
 const bind=[b.deviceId,hash,b.ownerId,email,at];
 // The insert and the conditional expiry change are one transaction.
 await one(env,`INSERT INTO test_device_renewals(receipt_id,device_id,previous_expiry,expires_at,renewed_at)
   SELECT ?,d.device_id,d.expires_at,min(p.valid_until,?),? FROM authorized_devices d ${scoped}
   AND d.expires_at=? AND p.valid_until>d.expires_at
   ON CONFLICT(device_id,previous_expiry) DO NOTHING RETURNING receipt_id`,
   crypto.randomUUID(),at+30*day,at,...bind,b.expiresAt);
 // A lost acknowledgement can be replayed for the same old expiry only.
 const r=await one(env,`SELECT t.receipt_id,t.expires_at FROM test_device_renewals t JOIN authorized_devices d ON t.device_id=d.device_id ${scoped}
   AND t.previous_expiry=? AND t.expires_at=d.expires_at AND t.expires_at<=p.valid_until AND t.expires_at>?`,
   ...bind,b.expiresAt,now());
 if(!r)throw Error('Renewal not confirmed');
 return {receiptId:r.receipt_id,deviceId:b.deviceId,previousExpiry:b.expiresAt,expiresAt:r.expires_at,recoveryAuthorized:false};
}
