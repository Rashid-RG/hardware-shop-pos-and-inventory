// Internal issuer only: trusted administration must independently approve the
// owner row before issuing. No admin issuance HTTP route.
import {hashInstallationCredential} from './delivery-ledger.mjs';
const tokenValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(v);
const identity=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const emailValid=v=>typeof v==='string'&&v.length<=254&&v===v.toLowerCase()&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v);
const nowSeconds=()=>Math.floor(Date.now()/1000);
const randomToken=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function inviteHash(token){
 if(!tokenValid(token))throw Error('Invalid invitation.');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['ARS mail invitation v1',token])));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
// The trusted operator can retain the exact package before a remote write.
// The public redemption route cannot call these issuer operations.
export function prepareMailEnrollmentInvite({ownerId,expectedEmail}={}){
 if(!identity(ownerId)||!emailValid(expectedEmail))throw Error('Approved owner required.');
 return Object.freeze({invite:randomToken(),ownerId,email:expectedEmail,installationId:crypto.randomUUID(),expiresAt:nowSeconds()+900});
}
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
export async function publishPreparedMailEnrollmentInvite(db,prepared){
 const now=nowSeconds();
 if(!prepared||typeof prepared!=='object'||Array.isArray(prepared)||Object.keys(prepared).length!==5||!['invite','ownerId','email','installationId','expiresAt'].every(k=>Object.hasOwn(prepared,k))||!identity(prepared.ownerId)||!emailValid(prepared.email)||!tokenValid(prepared.invite)||!uuid(prepared.installationId)||!Number.isSafeInteger(prepared.expiresAt)||prepared.expiresAt<=now||prepared.expiresAt>now+900)throw Error('Prepared invitation unavailable.');
 const {invite,ownerId,email,installationId,expiresAt}=prepared;
 const hash=await inviteHash(invite);
 const inserted=await db.prepare("INSERT INTO mail_enrollment_invites(owner_id,owner_revision,email,installation_id,invite_hash,issued_at,expires_at) SELECT o.owner_id,o.revision,o.email,?,?,?,? FROM mail_owners o WHERE o.owner_id=? AND o.email=? COLLATE BINARY AND o.enabled=1 AND o.verified=0 AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=o.owner_id) ON CONFLICT(owner_id) DO NOTHING RETURNING owner_id,email,installation_id,expires_at").bind(installationId,hash,expiresAt-900,expiresAt,ownerId,email).first();
 // Exact same-package reconciliation is read-only, and only while the
 // approved owner and unused invitation remain eligible. Never replace a row.
 const row=inserted||await db.prepare("SELECT e.owner_id,e.email,e.installation_id,e.expires_at FROM mail_enrollment_invites e JOIN mail_owners o ON o.owner_id=e.owner_id AND o.revision=e.owner_revision WHERE e.owner_id=? AND e.email=? COLLATE BINARY AND o.email=e.email COLLATE BINARY AND e.installation_id=? AND e.invite_hash=? AND e.expires_at=? AND e.expires_at>? AND e.revoked=0 AND e.redeemed_at IS NULL AND o.enabled=1 AND o.verified=0 AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=o.owner_id)").bind(ownerId,email,installationId,hash,expiresAt,nowSeconds()).first();
 if(!row||row.owner_id!==ownerId||row.email!==email||row.installation_id!==installationId||Number(row.expires_at)!==expiresAt||expiresAt<=nowSeconds())throw Error('Enrollment invitation unavailable.');
 return Object.freeze({invite,ownerId,email,installationId,expiresAt});
}
export async function issueMailEnrollmentInvite(db,options){
 return publishPreparedMailEnrollmentInvite(db,prepareMailEnrollmentInvite(options));
}
// Only a one-time invitation and a client-generated bootstrap token are
// accepted. Recipient and installation identity come from retained authority.
// Exact replays are reconciled through /v1/installation/status, not redemption.
export async function redeemMailEnrollmentInvite(db,{invite,bootstrapToken}={}){
 if(!tokenValid(invite)||!tokenValid(bootstrapToken)||invite===bootstrapToken)return {state:'not-confirmed'};
 try{
  const hash=await inviteHash(invite),credentialHash=await hashInstallationCredential(bootstrapToken),now=nowSeconds();
  const row=await db.prepare("UPDATE mail_enrollment_invites SET redeemed_at=?,credential_hash=? WHERE invite_hash=? AND redeemed_at IS NULL AND revoked=0 AND expires_at>? RETURNING owner_id,email,installation_id").bind(now,credentialHash,hash,now).first();
  return row?{state:'enrolled',ownerId:row.owner_id,email:row.email,installationId:row.installation_id}:{state:'not-confirmed'};
 }catch{return {state:'not-confirmed'};}
}
