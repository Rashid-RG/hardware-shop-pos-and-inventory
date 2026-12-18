// Trusted operator primitives only. No public route or automatic approval.
const identity=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const emailValid=v=>typeof v==='string'&&v.length<=254&&v===v.toLowerCase()&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const tokenValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(v);
const seconds=()=>Math.floor(Date.now()/1000);
async function inviteHash(token){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['ARS mail invitation v1',token])));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
// An operator must independently verify the approval evidence before calling.
// The evidence reference is not itself proof of identity or email ownership.
export async function approveStagingOwner(db,{ownerId,email,evidenceRef,dailyLimit}={}){
 if(!identity(ownerId)||!emailValid(email)||!identity(evidenceRef)||!Number.isSafeInteger(dailyLimit)||dailyLimit<1||dailyLimit>1000)throw Error('Reviewed owner approval required.');
 await db.prepare("INSERT INTO mail_owner_approvals(owner_id,email,evidence_ref,daily_limit,approved_at) VALUES(?,?,?,?,?) ON CONFLICT(owner_id) DO NOTHING RETURNING owner_id").bind(ownerId,email,evidenceRef,dailyLimit,seconds()).first();
 const row=await db.prepare("SELECT a.owner_id,a.email,a.evidence_ref,a.daily_limit,a.approved_at FROM mail_owner_approvals a JOIN mail_owners o ON o.owner_id=a.owner_id AND o.email=a.email COLLATE BINARY AND o.daily_limit=a.daily_limit WHERE a.owner_id=? AND a.email=? COLLATE BINARY AND a.evidence_ref=? AND a.daily_limit=? AND o.revision=1 AND o.enabled=1 AND o.verified=0 AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=o.owner_id)").bind(ownerId,email,evidenceRef,dailyLimit).first();
 if(!row)throw Error('Owner approval unavailable.');
 return Object.freeze({state:'approved',ownerId,approvedAt:Number(row.approved_at)});
}
// Prepared package must already be retained privately by the operator.
// The reviewed previous UUID is mandatory, even for exact resume.
export async function replaceExpiredInvitation(db,{previousInstallationId,prepared}={}){
 const now=seconds();
 if(!uuid(previousInstallationId)||!prepared||typeof prepared!=='object'||Array.isArray(prepared)||Object.keys(prepared).length!==5||!['invite','ownerId','email','installationId','expiresAt'].every(k=>Object.hasOwn(prepared,k))||!identity(prepared.ownerId)||!emailValid(prepared.email)||!uuid(prepared.installationId)||prepared.installationId===previousInstallationId||!tokenValid(prepared.invite)||!Number.isSafeInteger(prepared.expiresAt)||prepared.expiresAt<=now||prepared.expiresAt>now+900)throw Error('Reviewed expired invitation and retained successor required.');
 const {invite,ownerId,email,installationId,expiresAt}=prepared,hash=await inviteHash(invite);
 await db.prepare("UPDATE mail_enrollment_invites SET installation_id=?,invite_hash=?,issued_at=?,expires_at=? WHERE owner_id=? AND email=? COLLATE BINARY AND installation_id=? AND revoked=0 AND redeemed_at IS NULL AND expires_at<=? AND EXISTS(SELECT 1 FROM mail_owners o WHERE o.owner_id=mail_enrollment_invites.owner_id AND o.revision=mail_enrollment_invites.owner_revision AND o.email=mail_enrollment_invites.email COLLATE BINARY AND o.enabled=1 AND o.verified=0) AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=mail_enrollment_invites.owner_id) RETURNING owner_id").bind(installationId,hash,expiresAt-900,expiresAt,ownerId,email,previousInstallationId,now).first();
 const row=await db.prepare("SELECT e.owner_id,e.email,e.installation_id,e.expires_at FROM mail_enrollment_invites e JOIN mail_owners o ON o.owner_id=e.owner_id AND o.revision=e.owner_revision JOIN mail_enrollment_retired r ON r.owner_id=e.owner_id AND r.owner_revision=e.owner_revision AND r.email=e.email COLLATE BINARY AND r.successor_installation_id=e.installation_id WHERE e.owner_id=? AND e.email=? COLLATE BINARY AND o.email=e.email COLLATE BINARY AND e.installation_id=? AND e.invite_hash=? AND e.expires_at=? AND e.expires_at>? AND r.installation_id=? AND e.revoked=0 AND e.redeemed_at IS NULL AND o.enabled=1 AND o.verified=0 AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=o.owner_id)").bind(ownerId,email,installationId,hash,expiresAt,seconds(),previousInstallationId).first();
 if(!row||Number(row.expires_at)!==expiresAt||expiresAt<=seconds())throw Error('Invitation replacement unavailable.');
 return Object.freeze({invite,ownerId,email,installationId,expiresAt});
}

// Same setup only. The reviewed issue time identifies the predecessor even
// after multiple expirations. Never retry a write with a different package.
export async function reissueExpiredSetup(db,{setupId,previousIssuedAt,prepared}={}){
 const now=seconds();
 if(!uuid(setupId)||!Number.isSafeInteger(previousIssuedAt)||previousIssuedAt<=0||previousIssuedAt+900>now||
    !prepared||Object.keys(prepared).sort().join(',')!=='email,expiresAt,installationId,invite,ownerId'||
    prepared.installationId!==setupId||!identity(prepared.ownerId)||!emailValid(prepared.email)||
    !tokenValid(prepared.invite)||!Number.isSafeInteger(prepared.expiresAt)||prepared.expiresAt<=now||prepared.expiresAt>now+900)
  throw Error('Expired predecessor and matching retained setup invitation required.');
 const {ownerId,email,expiresAt,invite}=prepared;
 const hash=await inviteHash(invite);
 const eligible=`e.owner_id=? AND e.email=? COLLATE BINARY AND e.installation_id=?
  AND e.revoked=0 AND e.redeemed_at IS NULL AND e.credential_hash IS NULL
  AND EXISTS(SELECT 1 FROM mail_owners o JOIN mail_owner_approvals a ON a.owner_id=o.owner_id
   AND a.email=o.email COLLATE BINARY AND a.daily_limit=o.daily_limit
   WHERE o.owner_id=e.owner_id AND o.email=e.email COLLATE BINARY AND o.revision=e.owner_revision
   AND o.enabled=1 AND o.verified=0)
  AND NOT EXISTS(SELECT 1 FROM mail_installations i WHERE i.owner_id=e.owner_id OR i.installation_id=e.installation_id)`;
 await db.prepare(`UPDATE mail_enrollment_invites AS e SET invite_hash=?,issued_at=?,expires_at=?
  WHERE ${eligible} AND e.issued_at=? AND e.expires_at=? AND e.expires_at<=unixepoch()
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_invite_replace_or_reissue')
  RETURNING owner_id`).bind(hash,expiresAt-900,expiresAt,ownerId,email,setupId,previousIssuedAt,previousIssuedAt+900).first();
 const row=await db.prepare(`SELECT e.owner_id FROM mail_enrollment_invites e
  JOIN mail_invite_reissues r ON r.successor_hash=e.invite_hash AND r.owner_id=e.owner_id
   AND r.installation_id=e.installation_id AND r.owner_revision=e.owner_revision AND r.email=e.email COLLATE BINARY
  WHERE ${eligible} AND r.issued_at=? AND e.invite_hash=? AND e.expires_at=? AND e.expires_at>unixepoch()`)
  .bind(ownerId,email,setupId,previousIssuedAt,hash,expiresAt).first();
 if(row?.owner_id!==ownerId)throw Error('Same-setup reissue not confirmed.');
 return Object.freeze({...prepared});
}
