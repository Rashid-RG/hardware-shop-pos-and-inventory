import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localRecoveryRuntimeAllowed} from '../scripts/local-recovery-runtime-policy.mjs';
const approved={platform:'win32',windowsPilot:true,bootstrapDisabled:false,external:true,production:true,loopback:true,managedRuntime:true,verifiedDesktop:true,operational:true};
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('verified ordinary and selected permanent Windows desktop sessions permit local recovery capability',()=>{
 assert.equal(localRecoveryRuntimeAllowed(approved),true);
 assert.equal(localRecoveryRuntimeAllowed({...approved,external:false}),true);
});
test('arbitrary external runtime, hosted, readiness-only and interrupted sessions fail closed',()=>{
 for(const [field,value] of Object.entries({platform:'linux',windowsPilot:false,bootstrapDisabled:true,production:false,loopback:false,managedRuntime:false,verifiedDesktop:false,operational:false})){
  assert.equal(localRecoveryRuntimeAllowed({...approved,[field]:value}),false,field);
 }
 for(const key of Object.keys(approved)) {const copy={...approved};delete copy[key];assert.equal(localRecoveryRuntimeAllowed(copy),false,key);}
 assert.equal(localRecoveryRuntimeAllowed(),false);
});
test('server obtains managed capability from verified startup and retains owner and secret controls',()=>{
 const s=read('server.ts');
 const policy=s.slice(s.indexOf('const localRecoverySupported ='),s.indexOf('const localRecoveryKey ='));
 assert.match(policy,/runtimePaths\.root\.toLowerCase\(\)===installedStartupLocations\(\)\.runtime\.toLowerCase\(\)/);
 assert.match(policy,/manualBackupMode\(\)==='windows-installed'/);
 assert.match(policy,/verifiedDesktop:!!desktopCheckpoint\|\|verifiedOperationalRelease/);
 assert.match(policy,/operational:!nativeCoordinator&&!recoveryColdStart&&!startupGateHeld&&!shutdownRequested&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!writerHeartbeatRetrying&&!!singleWriterLease/);
 const startup=s.slice(s.indexOf('const finishStartupTransition'),s.indexOf('const releaseSingleWriterLease'));
 assert.match(startup,/const selectedReleaseVerified=await assertOperationalStartup/);
 assert.ok(startup.indexOf('verifiedOperationalRelease=selectedReleaseVerified===true')>startup.indexOf('startupGateHeld=false;'));
 const owner=s.slice(s.indexOf('const requireLocalRecoveryOwner:'),s.indexOf("app.get('/api/admin/offline-recovery'"));
 assert.match(owner,/127\.0\.0\.1/);
 assert.match(owner,/auth.role!=='Super Admin' \|\| auth.scopedShopId \|\| auth.fixedShopId \|\| \(auth.allowedShopIds\|\|\[\]\).length/);
 assert.match(owner,/if\(!localRecoverySupported\(\)\)/);
 const smtp=s.slice(s.indexOf("app.post('/api/admin/email-recovery'"),s.indexOf('// Owner notification enrollment'));
 assert.match(smtp,/bcrypt.compare\(currentPassword,account.passwordHash\)/);
 assert.match(smtp,/requireTLS:true/);
 assert.match(smtp,/if\(!localRecoverySupported\(\)\)return res.status\(503\)/);
 assert.match(smtp,/createCipheriv\('aes-256-gcm',localRecoveryKey\(\),iv\)/);
 assert.match(smtp,/fs.writeFileSync\(localRecoveryFile,envelope,\{flag:'wx',mode:0o600\}\)/);
 const selected=read('scripts/installed-operational-restart.mjs').split('export async function assertOperationalStartup(')[1];
 assert.match(selected,/if\(!r\)\{if\(verifiedRepair\)await check\(\);return verifiedRepair;\}/);
 assert.match(selected,/Operational database identity mismatch/);
 assert.match(selected,/await check\(\);\s+return true;\s*\}/);
});
test('account workspace is height-bounded, sectioned and routes first setup directly to email',()=>{
 const ui=read('src/App.tsx');
 const panel=ui.slice(ui.indexOf('{isProfileModalOpen && ('));
 assert.match(panel,/role="dialog" aria-modal="true" aria-labelledby="account-settings-title"/);
 assert.match(panel,/max-h-\[calc\(100dvh-1rem\)\]/);
 assert.match(panel,/min-h-0 min-w-0 flex-1 overflow-y-auto/);
 for(const section of ['profile','email','recovery']) assert.ok(panel.includes("profileSection==='"+section+"'"));
 assert.match(panel,/disabled=\{ownerKeyBusy\|\|smtpConfigBusy\|\|isSavingProfile\|\|profileEmailBusy\|\|!!ownerKeyValue\}/);
 assert.match(ui,/const navigateProfile=[^\n]*\n\s*if\(ownerKeyBusy\|\|smtpConfigBusy\|\|isSavingProfile\|\|profileEmailBusy\|\|!!ownerKeyValue\)return;/);
 assert.match(ui,/if\(!discard&&dirty\)\{setProfileDiscardTarget\(target\);return;\}/);
 assert.doesNotMatch(panel,/<BusinessEmailPanel[^>]*onConfigureTransport/);
 assert.match(panel,/profileEmailStatus && !profileEmailStatus\.managedSignup && !profileEmailStatus\.managedStaging && !profileEmailStatus\.managedActivated && <details /);
 assert.match(panel,/<summary[^>]*>Advanced · Administrator settings<\/summary>\s*<button[^>]*onClick=\{openRecoveryPanel\}[^>]*>Manage manual SMTP connection<\/button>/);
 assert.match(ui,/openProfileModal\('email'\)/);
 assert.match(ui,/setEmailPanelRevision\(value=>value\+1\)/);
 assert.match(panel,/key=\{emailPanelRevision\}><BusinessEmailPanel/);
});
