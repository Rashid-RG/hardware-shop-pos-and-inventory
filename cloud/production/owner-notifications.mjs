// An optional, distinct notification credential. A mailbox proof alone or
// an invoice device alone cannot send owner mail or select its recipient.
import {hashInstallationCredential} from '../mail-relay/delivery-ledger.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export const notificationsConfigured=env=>env.MAIL_RELAY_MODE==='production-invoices'&&
 env.MAIL_OWNER_NOTIFICATIONS_ENABLED==='true'&&uuid(env.APPROVED_NOTIFICATION_ID)&&
 env.APPROVED_NOTIFICATION_ID!==env.APPROVED_SETUP_ID&&env.MAIL_INVOICE_REVIEW_ENABLED==='true';
const reviewed=` FROM mail_installations i
 JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 JOIN mail_invoice_review r ON r.source_id=i.installation_id AND r.owner_revision=i.owner_revision
 JOIN mail_installations d ON d.installation_id=r.device_id AND d.owner_id=i.owner_id AND d.owner_revision=i.owner_revision
 WHERE i.installation_id=? AND i.owner_id='self_'||i.installation_id AND o.email=? COLLATE BINARY
 AND i.scope='verification' AND i.revoked=0 AND i.expires_at>unixepoch() AND o.enabled=1 AND o.verified=1
 AND r.approved_at<=unixepoch() AND r.revoked=0 AND r.device_id<>?
 AND d.scope='notifications' AND d.revoked=0 AND d.expires_at>unixepoch()`;
export async function enableOwnerNotifications(env,token,body){
 if(!notificationsConfigured(env)||!body||Object.keys(body).sort().join(',')!=='deviceId,invoiceToken,nextToken'||
    body.deviceId!==env.APPROVED_NOTIFICATION_ID||new Set([token,body.invoiceToken,body.nextToken]).size!==3)return false;
 const inserted=await env.DB.prepare(`INSERT INTO mail_installations
 (installation_id,owner_id,owner_revision,credential_hash,scope,expires_at)
 SELECT ?,i.owner_id,i.owner_revision,?,'notifications',unixepoch()+2592000`+reviewed+
 ' AND i.credential_hash=? AND d.credential_hash=? ON CONFLICT DO NOTHING RETURNING installation_id')
 .bind(body.deviceId,await hashInstallationCredential(body.nextToken),env.APPROVED_SETUP_ID,
 env.APPROVED_OWNER_EMAIL,body.deviceId,await hashInstallationCredential(token),
 await hashInstallationCredential(body.invoiceToken)).first();
 return inserted?.installation_id===body.deviceId;
}
export async function ownerNotificationReady(env,auth){
 if(!notificationsConfigured(env)||auth.installationId!==env.APPROVED_NOTIFICATION_ID||
  auth.ownerId!=='self_'+env.APPROVED_SETUP_ID||auth.recipient!==env.APPROVED_OWNER_EMAIL)return false;
 const row=await env.DB.prepare('SELECT 1 AS ready'+reviewed+' AND i.owner_revision=? LIMIT 1')
  .bind(env.APPROVED_SETUP_ID,env.APPROVED_OWNER_EMAIL,auth.installationId,auth.revision).first();
 return row?.ready===1;
}
