import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ownerVerificationEmail} from '../backend/services/businessEmail.mjs';
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
test('business email OTP is distinct from password reset',()=>{
 const mail=ownerVerificationEmail('012345');
 assert.match(mail.text,/012345/);assert.match(mail.text,/10 minutes/);assert.doesNotMatch(mail.text,/reset your password/);
 assert.throws(()=>ownerVerificationEmail('123'));
});
test('owner binding requires local unrestricted role, fresh password, and matching live account',()=>{
 const code=server.slice(server.indexOf('const requireBusinessEmailOwner:'),server.indexOf('// Safe, read-only support snapshot.'));
 assert.match(code,/auth\.scopedShopId\|\|auth\.fixedShopId/);
 assert.match(code,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(code,/user_created_at=\$2 AND email=\$3 AND auth_revision=\$4 AND challenge_id=\$5 AND expires_at>NOW\(\) AND attempts<5/);
 assert.match(code,/timingSafeEqual/);
 assert.match(code,/attempts=attempts\+1/);
 assert.match(code,/ON CONFLICT\(id\) DO NOTHING RETURNING id/);
 assert.match(code,/await client.query\('COMMIT'\);[\s\S]*registrationEmail\(\{name:account.name,verified:true\}\)/);
});

test('registration OTP starts only from matching successful unrestricted administrator login',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const panel=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
 const login=app.slice(app.indexOf('const handleLogin = async'),app.indexOf('const handleLogin = async')+4000);
 const approved=login.indexOf('const user: AuthUser = data.user');
 const match=login.indexOf('user.email.toLowerCase()===registrationEmailPending',approved);
 const request=login.indexOf('beginRegistrationEmailVerification(token,user.email,loginPassword)',match);
 assert.ok(approved>=0&&match>approved&&request>match);
 assert.match(login.slice(match,request),/user.role==='Super Admin'.*!user.scopedShopId.*!user.fixedShopId/);
 const helper=panel.slice(panel.indexOf('export async function beginRegistrationEmailVerification'),panel.indexOf('export default function BusinessEmailPanel'));
 assert.match(helper,/status\.verified!==false\|\|status\.transportConfigured!==true/);
 assert.match(helper,/status\.email\.toLowerCase\(\)!==email\.toLowerCase\(\)/);
 assert.match(helper,/currentPassword,reactivate:false/);
 assert.doesNotMatch(helper,/localStorage|sessionStorage|console\./);
 assert.match(panel,/const initial=registrationVerification\?\?/);
 assert.match(app,/Finish later/);
});


test('email verification provides explicit keyboard-friendly steps without changing protected requests',()=>{
 const panel=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.match(panel,/Step 1 of 2 · Confirm identity/);
 assert.match(panel,/Step 2 of 2 · Email code/);
 assert.match(panel,/autoComplete="one-time-code" inputMode="numeric" pattern="\[0-9\]\{6\}"/);
 assert.match(panel,/codeInput\.current\?\.focus\(\)/);
 assert.match(panel,/if\(!busy&&code\.length===6\)void operate\('verify'\)/);
 assert.match(panel,/if\(!busy&&password\)void operate\('request'\)/);
 assert.match(panel,/if\(running\.current\|\|busy\)return/);
 assert.match(panel,/currentPassword:password,reactivate:\(status\?\.verified===true&&!status\.deliveryProtected\)\|\|status\?\.precisionRepairRequired===true/);
 assert.match(panel,/challengeId:challenge,code,reactivate:\(status\?\.verified===true&&!status\.deliveryProtected\)\|\|status\?\.precisionRepairRequired===true,confirmation:'RESUME NEW NOTIFICATIONS ONLY'/);
 assert.match(panel,/finally\{setPassword\(''\);setBusy\(false\)/);
 assert.match(panel,/Provider acceptance is not confirmation of inbox delivery/);
 const start=app.indexOf('{registrationGuide && authUser?.role');
 const guide=app.slice(start,app.indexOf('{isProfileModalOpen &&',start));
 assert.match(guide,/min-h-0 flex-1 overflow-y-auto/);
 assert.match(guide,/shrink-0 flex flex-wrap justify-end/);
 assert.match(guide,/Finish later/);
 assert.match(guide,/Open backup setup/);
});


test('My account separates five sections while keeping owner-only service access and existing password authorization',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const view=app.slice(app.indexOf('{isProfileModalOpen &&'));
 for(const name of ['Personal profile','Business email','Notifications','Security','Cloud backup'])assert.ok(view.includes("name:'"+name+"'"),name);
 assert.match(view,/item\.id==='profile'\|\|item\.id==='recovery'\|\|\(authUser\?\.role==='Super Admin'&&!authUser\.scopedShopId&&!authUser\.fixedShopId&&!\(authUser\.allowedShopIds\|\|\[\]\)\.length\)/);
 assert.match(view,/profileSection==='notifications'\|\|profileSection==='cloud'/);
 assert.match(view,/onStatusChange=\{setProfileEmailStatus\} onBusyChange=\{setProfileEmailBusy\}/);
 assert.match(view,/disabled=\{ownerKeyBusy\|\|smtpConfigBusy\|\|isSavingProfile\|\|profileEmailBusy\|\|!!ownerKeyValue\}/);
 assert.match(view,/Keep editing/);
 assert.match(view,/navigateProfile\(profileDiscardTarget,true\)/);
 assert.match(view,/Secure address changes are not available in this release/);
 const save=app.slice(app.indexOf('const handleProfileSave = async'),app.indexOf('if (!authUser && setupRequired)'));
 assert.match(save,/profileSaveLock\.current\|\|isSavingProfile/);
 assert.match(save,/wantsPasswordChange=|const wantsPasswordChange = profileSection==='recovery'/);
 assert.match(save,/name: wantsPasswordChange\?authUser\.name:profileName/);
 assert.match(save,/currentPassword: wantsPasswordChange\?profileCurrentPassword:''/);
 assert.match(save,/newPassword: wantsPasswordChange\?profileNewPassword:''/);
 assert.match(save,/apiRequest\('\/api\/profile',\s*\{\s*method: 'PUT'/);
 assert.match(save,/profileSaveLock\.current=false;setIsSavingProfile\(false\)/);
 assert.match(app,/if\(!discard&&dirty\)\{setProfileDiscardTarget\(target\);return;\}/);
});
test('notification summary uses an existing status snapshot and cloud section cannot initiate recovery',()=>{
 const panel=readFileSync(new URL('../src/components/AccountServiceStatus.tsx',import.meta.url),'utf8');
 const email=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
 assert.match(email,/onStatusChange\?\.\(status\)/);
 assert.match(email,/onBusyChange\?\.\(busy\)/);
 assert.match(panel,/Last status loaded in Business email during this account session/);
 assert.match(panel,/Email status has not been confirmed/);
 assert.match(panel,/Provider acceptance is not confirmation of inbox delivery/);
 assert.match(panel,/Backup verification is not performed in My account/);
 assert.doesNotMatch(panel,/\bfetch\(|localStorage|sessionStorage|setActiveTab|method:/);
});


test('managed registration is explicitly staged, locally authorized and cannot activate the live notification owner',()=>{
 const route=server.slice(server.indexOf("app.post('/api/admin/managed-mail-staging/:action'"),server.indexOf('// Safe, read-only support snapshot.'));
 assert.match(route,/requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner,recoveryLimiter/);
 assert.match(route,/!managedMailStagingSelected\(\)\|\|!cloudWizardAvailable\(req\)\|\|!backupChangeObservationAllowed\(\)\|\|recoveryColdStart/);
 assert.match(route,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(route,/req\.body\?\.consent!==true/);
 assert.match(route,/NOT EXISTS\(SELECT 1 FROM ars_business_email_owner\).*NOT EXISTS\(SELECT 1 FROM ars_business_email_outbox\).*NOT EXISTS\(SELECT 1 FROM ars_business_email_verification\)/);
 assert.match(route,/getAuthRevision\(latest\)!==authRevision/);
 assert.match(route,/identity\.database_oid===database\.database_oid/);
 assert.match(route,/process\.env\.ARS_MANAGED_MAIL_BOOTSTRAP_ID/);
 assert.doesNotMatch(route,/req\.body\?\.bootstrapId|req\.body\?\.origin|INSERT INTO|UPDATE ars_business_email|createEmailDeliveryBinding|sendMail\(/);
 assert.match(server,/if\(row\.transport!=='smtp'\|\|managedMailStagingSelected\(\)\)return/);
 assert.match(server,/if\(!ownerDeliveryAllowed\(\)\|\|process\.platform!=='win32'\|\|!installedBackupMode\(\)\)return/);
 const panel=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
 assert.match(panel,/if\(status\.managedStaging\)return \{status,message:/);
 assert.match(panel,/Check previously completed verification/);
 assert.match(panel,/Automatic delivery remains disabled/);
});


test('managed activation and scheduling require separate staging switches and never replace SMTP owner history',()=>{
 const route=server.slice(server.indexOf("app.post('/api/admin/managed-mail-staging/activate'"),server.indexOf('// Staging-only registration.'));
 assert.match(route,/requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner,recoveryLimiter/);
 assert.match(route,/!activationAllowed\(\)\|\|!cloudWizardAvailable\(req\)\|\|!backupChangeObservationAllowed\(\)\|\|recoveryColdStart/);
 assert.match(route,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(route,/confirmation!=='ACTIVATE NEW MANAGED NOTIFICATIONS'/);
 assert.match(route,/await acquireTransactionFence\(c\)/);
 assert.match(route,/pg_advisory_xact_lock/);
 assert.match(route,/existing\.transport!=='managed'/);
 assert.match(route,/history\?\.present!==false/);
 assert.match(route,/INSERT INTO ars_business_email_owner[\s\S]*'managed'\) ON CONFLICT\(id\) DO NOTHING/);
 assert.match(route,/await assertWriterBeforeCommit\(\);await c\.query\('COMMIT'\)/);
 assert.doesNotMatch(route,/DELETE FROM|TRUNCATE|sendMail\(/);
 const worker=server.slice(server.indexOf('const deliverInvoiceEmail=async()=>{'),server.indexOf('let lastDigestAttempt=0;'));
 assert.match(worker,/if\(managedMailStagingSelected\(\)&&!ownerDeliveryAllowed\(\)\)return/);
 assert.match(worker,/if\(row\.transport==='managed'\)/);
 assert.match(worker,/if\(!selected\|\|!backgroundAllowed\(\)\|\|!ownerDeliveryAllowed\(\)\)return/);
 assert.match(route,/profile.consent\(req.body\):managedMailActivationAllowed\(\)/);
 assert.match(route,/if\(!profile.proof\(proof\)\)throw/);
 assert.match(worker,/profile\?!!installedTestOwnerProfile\(\):managedMailDeliveryAllowed\(\)/);
 assert.match(worker,/if\(profile&&!profile.selected\(row\)\)return/);
 assert.match(worker,/if\(profile&&!profile.bound\(selected.binding\)\)return/);
 assert.match(worker,/managed:createManagedOutboxAdapter/);
 assert.match(worker,/reserveDelivery:job=>selected\.guard\.reserve\(job\)/);
 assert.match(worker,/if\(row\.transport!=='smtp'\|\|managedMailStagingSelected\(\)\)return/);
 assert.match(server,/const managedMailActivationAllowed=\(\)=>managedMailStagingSelected\(\)&&process\.env\.ARS_MANAGED_MAIL_STAGING_ACTIVATION==='true'/);
 assert.match(server,/const managedMailDeliveryAllowed=\(\)=>managedMailActivationAllowed\(\)&&process\.env\.ARS_MANAGED_MAIL_STAGING_DELIVERY==='true'/);
 const panel=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
 assert.match(panel,/!activationConsent\|\|!staged\|\|!status\.managedActivationAvailable\|\|!password/);
 assert.match(panel,/confirmation:'ACTIVATE NEW MANAGED NOTIFICATIONS'/);
 assert.match(panel,/Staging delivery selected; current service authorization and actual delivery are not confirmed/);
});


test('fresh managed activation queues the welcome event inside the same fenced owner transaction',()=>{
 const route=server.slice(server.indexOf("app.post('/api/admin/managed-mail-staging/activate'"),server.indexOf('// Staging-only registration.'));
 const created=route.indexOf('if(created.rowCount!==1)');
 const welcome=route.indexOf('await enqueueManagedWelcome(c,selected,account.name)',created);
 const commit=route.indexOf("await c.query('COMMIT')",welcome);
 assert.ok(created>=0&&welcome>created&&commit>welcome);
 assert.match(route,/if\(!await enqueueManagedWelcome\(c,selected,account\.name\)\)throw Error/);
 assert.doesNotMatch(route,/sendMail\(/);
});

test('owner timestamps are read as exact PostgreSQL text and precision repair is explicitly gated',()=>{
 const section=server.slice(server.indexOf('async function precisionRepairOwner'),server.indexOf('// Activation is a distinct'));
 assert.equal((section.match(/SELECT id,created_at::text AS created_at FROM users/g)||[]).length,2);
 assert.match(section,/o\.user_created_at=date_trunc\('milliseconds',u\.created_at\) AND o\.user_created_at<u\.created_at/);
 assert.match(section,/if\(repair&&!guard\)throw Error/);
 assert.match(section,/precisionRepairRequired=!!precisionCandidate&&!!await currentEmailDeliveryGuard/);
 assert.match(section,/verified:result\.rowCount===1,precisionRepairRequired/);
 assert.match(section,/email-precision-repair-v1/);
 assert.match(section,/user_created_at=\$3 WHERE id='owner' AND revision=\$2 AND user_created_at=\$4 AND user_id=\$5 AND email=\$6/);
 assert.match(section,/confirmation!=='RESUME NEW NOTIFICATIONS ONLY'/);
 assert.match(section,/quarantinePreviousOwnerJobs/);
 assert.match(section,/replaceEmailDeliveryBinding/);
});

test('precision-only repair retains the existing revision and intent evidence without file publication',()=>{
 const section=server.slice(server.indexOf("app.post('/api/admin/business-email/verify'"),server.indexOf('// Activation is a distinct'));
 assert.match(section,/if\(context\.repair\)ownerRevision=context\.ownerRevision/);
 assert.match(section,/if\(context\.repair\)\{\s*if\(!await openEmailDeliveryGuard\(runtimePaths\.root,ownerRevision,context\.identity\)\)throw Error[\s\S]*?\}else await replaceEmailDeliveryBinding/);
 assert.match(server,/precisionRepairBlocked=!!precisionCandidate&&!precisionRepairRequired/);
});

test('owner revision retains string typing and validates original UUID before opening replay evidence',()=>{
 assert.match(server,/let ownerRevision:string=randomUUID\(\)/);
 assert.match(server,/const revision=String\(\(owner\|\|repair\)\.revision\);\s*if\(!accountIdValid\(revision\)\)throw Error\('Invalid original owner revision\.'\);\s*const guard=await openEmailDeliveryGuard/);
});
