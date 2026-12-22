import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {desktopRecoveryProfile} from '../scripts/desktop-recovery-profile.mjs';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
test('recovery requires explicit opt-in at startup and while running in both profiles',()=>{
 for(const [build,origin] of [
  [{arsWindowsTestMailProtocol:'staging-owner-v1'},'https://recovery-test.example'],
  [{arsWindowsRecoveryProtocol:'production-recovery-v1',arsProductionWorkersSubdomain:'fixture'},'https://ars-account-recovery-production.fixture.workers.dev']
 ]){
  const env={ARS_LISTEN_HOST:'127.0.0.1',ARS_ACCOUNT_BROKER_ORIGIN:origin};
  assert.equal(desktopRecoveryProfile(build,env),null);
  for(const value of ['false','1','TRUE',true]){
   env.ARS_ACCOUNT_BROKER_ENABLED=value;
   assert.equal(desktopRecoveryProfile(build,env),null);
  }
  env.ARS_ACCOUNT_BROKER_ENABLED='true';
  const profile=desktopRecoveryProfile(build,env);
  assert.equal(profile.origin,origin);
  assert.equal(profile.allowed(),true);
  delete env.ARS_ACCOUNT_BROKER_ENABLED;
  assert.equal(profile.allowed(),false);
 }
});
test('account integration is opt-in, local verified owner only, with fresh password for mutations',async()=>{
 const server=await read('server.ts'),section=server.slice(server.indexOf('const accountBrokerOrigin='),server.indexOf("app.get('/api/backup/cloud-reconnect'"));
 assert.match(server,/const recoveryProfile=desktopRecoveryProfile\(buildPackage,process\.env\)/);
 assert.match(section,/const accountBrokerOrigin=recoveryProfile\?\.origin\|\|''/);
 assert.match(section,/const accountBrokerEnabled=\(\)=>process\.platform==='win32'&&recoveryProfile\?\.allowed\(\)===true/);
 assert.match(section,/requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner/);
 assert.match(section,/await verifiedCloudOwner\(req\)/);
 assert.match(section,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(section,/p.authRevision!==authRevision/);
 assert.match(section,/current.revision===owner.revision/);
 assert.match(section,/createAccountBrokerClient\(\{origin:accountBrokerOrigin,store,allowed:accountBrokerEnabled\}\)/);
 assert.doesNotMatch(section,/req.body.*deviceVerifier|res.json\(\{.*deviceVerifier/);
 assert.match(section,/backupChangeObservationAllowed\(\)/);
});
test('recovery panel does not expose protected secrets or change normal login',async()=>{
 const ui=await read('src/components/CloudAccountPanel.tsx'),view=await read('src/components/BackupRecoveryView.tsx');
 assert.match(view,/<CloudAccountPanel authToken=\{authToken\}/);
 assert.match(ui,/autoComplete="current-password"/);
 assert.match(ui,/rel="noopener noreferrer"/);
 assert.match(ui,/setPassword\(''\);setEnrollment\(''\);setApproval\(''\)/);
 assert.doesNotMatch(ui,/deviceVerifier|localStorage|sessionStorage|driveAccountId|keys\.password|keys\.salt/);
 assert.match(ui,/setRecoveryCode\(''\)/);
});

test('account recovery keeps original key material in backend and pins recovered Drive account',async()=>{
 const server=await read('server.ts'),section=server.slice(server.indexOf('const accountBrokerOrigin='),server.indexOf("app.get('/api/backup/cloud-reconnect'"));
 const drive=await read('scripts/drive-setup.mjs');
 assert.match(section,/withVerifiedManagedRecoveryKeys\(/);
 assert.match(section,/await broker.prepareEnvelope\(/);
 assert.match(section,/await broker.retryEnvelopePublication\(/);
 assert.match(section,/const keys=await broker.recoverKeys\(/);
 assert.match(section,/recoveryOnly:true,expectedOwnerEmail:owner.email/);
 assert.match(section,/expectedRecoveryAccountId:keys.driveAccountId,verifyRecoveryStillCurrent:checkDevice/);
 assert.match(section,/operationalRecoveryAuthorized:false/);
 assert.doesNotMatch(section,/res.json\(keys\)|result=keys/);
 assert.match(drive,/await firstCloudBackupVerified\(root\)/);
 assert.match(drive,/await verifyPriorCloudCopy\(ctx.exe,ctx.config,root,stage,ctx.passwordArgs\)/);
 assert.match(drive,/current.binding.verifiedOwnerEmail!==ctx.binding.verifiedOwnerEmail/);
 // Keep the final authorization check adjacent to publication on CRLF and LF checkouts.
 assert.match(drive,/await checkRecovery\(\);[ \t]*\r?\n[ \t]*await link\(config,resolve\(parent,'rclone\.conf'\)\);/);
 const ui=await read('src/components/CloudAccountPanel.tsx');
 assert.match(ui,/crypto.getRandomValues\(new Uint8Array\(32\)\)/);
 assert.match(ui,/!saved\|\|recoveryCode.length!==43/);
 assert.match(ui,/read-only/);
});
test('managed obscure decoding accepts only original 32-byte hex key format',async()=>{
 const {createCipheriv}=await import('node:crypto');
 const {revealManagedCryptKey}=await import('../scripts/drive-setup.mjs');
 // Independent fixture using upstream rclone format bytes and an explicit IV.
 const publicFormatKey=Buffer.from([156,147,91,72,115,10,85,77,107,253,124,99,200,134,169,43,211,144,25,142,184,18,138,251,244,222,22,43,139,149,246,56]);
 const iv=Buffer.from(Array.from({length:16},(_,i)=>i));
 const obscure=v=>{const c=createCipheriv('aes-256-ctr',publicFormatKey,iv);return Buffer.concat([iv,c.update(v),c.final()]).toString('base64url');};
 const original='0123456789abcdef'.repeat(4);
 assert.equal(revealManagedCryptKey(obscure(original)),original);
 assert.throws(()=>revealManagedCryptKey(obscure('x'.repeat(64))),/format differs/);
 assert.throws(()=>revealManagedCryptKey(obscure(original)+'='),/format differs/);
 assert.throws(()=>revealManagedCryptKey(obscure('short')),/format differs/);
});
