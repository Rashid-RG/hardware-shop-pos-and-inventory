import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Source-level boundary checks only. Do not treat these as HTTP, PostgreSQL,
// installed Windows or hosted provider acceptance.
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
function block(start,end){
 const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
 assert.ok(a>=0&&b>a,'Expected recovery source boundary');
 return source.slice(a,b);
}
test('managed recovery is owner-only, explicitly enabled and bound to the original local database',()=>{
 const s=block('const managedRecoveryAllowed=','let managedRecoveryBusy=');
 for(const fragment of ["managedMailActivationAllowed()","ARS_MANAGED_MAIL_STAGING_RECOVERY==='true'","localRecoverySupported()","backupChangeObservationAllowed()","!recoveryColdStart","req.socket.remoteAddress","account.role!=='Super Admin'","access.scopedShopId","access.fixedShopId","access.allowedShopIds","o.transport='managed'","o.enabled","o.verified_at IS NOT NULL","u.created_at=o.user_created_at","u.password_hash=$3","database.system_identifier","database.database_oid","openEmailDeliveryGuard(runtimePaths.root,owner.revision,database,'managed')","getAuthRevision(account)","ARS managed recovery secret v1","bindingStore.open(context)"])assert.ok(s.includes(fragment),fragment);
 assert.match(s,/transport='managed' AND \(user_id=\$1 OR lower\(email\)=\$2\)/);
 assert.doesNotMatch(s,/renewalEnabled:\s*true/);
});
test('managed challenge is committed and current before a single remote delivery',()=>{
 const s=block('async function requestManagedRecovery','const recoveryLimiter');
 assert.match(s,/if\(managedRecoveryBusy\|\|!managedRecoveryAllowed/);
 assert.match(s,/await acquireTransactionFence\(c\)/);
 assert.match(s,/managedRecoveryContext\(req,account,c,true\)/);
 assert.match(s,/INTERVAL '5 minutes'/);
 assert.match(s,/await assertWriterBeforeCommit\(\);await c.query\('COMMIT'\);c.release\(\)/);
 assert.ok(s.indexOf("await c.query('COMMIT')")<s.indexOf('await client.deliverRecovery'));
 assert.match(s,/digest=\$2 AND auth_revision=\$3 AND expires_at>NOW\(\) AND attempts<5/);
 assert.match(s,/expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId/);
 assert.equal(s.match(/client\.deliverRecovery\(/g)?.length,1);
 assert.doesNotMatch(s,/sendMail|nodemailer/);
});
test('existing Forgot Password endpoints retain generic request response and transactional reset protections',()=>{
 const request=block("app.post('/api/auth/recovery/request'","app.post('/api/auth/recovery/complete'");
 const complete=block("app.post('/api/auth/recovery/complete'","// A recovery key is a random");
 assert.match(request,/if \(!account\) return res.json\(message\)/);
 assert.ok(request.indexOf('void requestManagedRecovery(req,account)')<request.indexOf('nodemailer.createTransport'));
 assert.match(request,/void requestManagedRecovery\(req,account\);\s*return res.json\(message\)/);
 assert.match(complete,/await openManagedRecovery\(req,account\)/);
 assert.match(complete,/await useManagedRecovery\(account,client\)!==managed/);
 assert.match(complete,/managedRecoveryContext\(req,account,client,true\)/);
 assert.match(complete,/attempts<5 FOR UPDATE/);
 assert.match(complete,/row.auth_revision!==revision/);
 assert.match(complete,/timingSafeEqual/);
 assert.match(complete,/bcrypt.hash\(password,12\)/);
 assert.match(complete,/UPDATE auth_sessions SET revoked_at=NOW\(\)/);
 assert.match(complete,/UPDATE password_recovery SET expires_at=NOW\(\), attempts=5/);
 assert.match(complete,/await assertWriterBeforeCommit\(\)/);
 assert.doesNotMatch(complete,/deliverRecovery|sendMail/);
 const offline=block("app.post('/api/auth/offline-recovery/complete'","app.use('/api', requireAuth)");
 assert.match(offline,/offlineRecoveryLocal\(req\)/);
 assert.match(offline,/offline_owner_recovery/);
 assert.match(offline,/consumed_at=NOW\(\)/);
});
