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
 assert.match(section,/createAccountBrokerClient\(\{origin:accountBrokerOrigin,store,allowed:accountBrokerEnabled,stillCurrent\}\)/);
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
 const {revealManagedCryptKey,matchRecoveryDrive,configurationHash}=await import('../scripts/drive-setup.mjs');
 // Independent fixture using upstream rclone format bytes and an explicit IV.
 const publicFormatKey=Buffer.from([156,147,91,72,115,10,85,77,107,253,124,99,200,134,169,43,211,144,25,142,184,18,138,251,244,222,22,43,139,149,246,56]);
 const iv=Buffer.from(Array.from({length:16},(_,i)=>i));
 const obscure=v=>{const c=createCipheriv('aes-256-ctr',publicFormatKey,iv);return Buffer.concat([iv,c.update(v),c.final()]).toString('base64url');};
 const original='0123456789abcdef'.repeat(4);
 assert.equal(revealManagedCryptKey(obscure(original)),original);
 const accountId='original-drive',keys={password:original,salt:'a'.repeat(64),driveAccountId:accountId};
 const settings={'ars-drive':{scope:'drive.file',token:'temporary'},'ars-encrypted':{password:obscure(original),password2:obscure(keys.salt)}};
 const binding={schema:1,mode:'recovery-only',accountId,settingsHash:configurationHash(settings)};
 const proof=matchRecoveryDrive(binding,settings,accountId,keys);
 settings['ars-drive'].token='refreshed';
 assert.equal(matchRecoveryDrive(binding,settings,accountId),proof);
 assert.throws(()=>matchRecoveryDrive(binding,settings,'different-drive',keys));
 for(const change of [{mode:undefined},{accountId:'different-drive'},{schema:2},{settingsHash:'changed'}])
  assert.throws(()=>matchRecoveryDrive({...binding,...change},settings,accountId,keys));
 for(const change of [{password:'b'.repeat(64)},{salt:'b'.repeat(64)},{driveAccountId:'different-drive'}])
  assert.throws(()=>matchRecoveryDrive(binding,settings,accountId,{...keys,...change}));
 settings['ars-drive'].scope='drive';
 assert.throws(()=>matchRecoveryDrive(binding,settings,accountId,keys));
 assert.throws(()=>revealManagedCryptKey(obscure('x'.repeat(64))),/format differs/);
 assert.throws(()=>revealManagedCryptKey(obscure(original)+'='),/format differs/);
 assert.throws(()=>revealManagedCryptKey(obscure('short')),/format differs/);
});

test('replacement PC can retry a read-only backup search with no Drive setup or restore',async()=>{
 const source=await read('server.ts');
 const block=source.slice(source.indexOf('     const existing=await recoveryOnlyConnection();'),source.indexOf('     result={connected:true,recoveryOnly:true,operationalRecoveryAuthorized:false,discovery};'));
 assert.ok(block.length>100);
 const run=Function('rescan','recoveryOnlyConnection','freshDriveSetupStatus','activeBackupIdentity','broker','checkDevice',
  'readInstalledCloudSchedule','configureFreshDrive','verifyRecoveryDrive','backupChangeObservationAllowed',
  'discoverAccountRecoveryBackups','listEncryptedRecoverySets',`return (async()=>{
   const args={},code='fixture',backupRoot='fixture',id='device',owner={email:'owner@example.invalid',revision:'1'},authRevision='auth';
   let accountRecoveryCandidate=null;
   ${block}
   return {accountRecoveryCandidate,discovery};
  })()`);
 const {discoverAccountRecoveryBackups}=await import('../scripts/account-recovery-discovery.mjs');
 let mode=true,current=true,lists=0,proof='bound',db='one';
 const unexpected=()=>assert.fail('Never configure or replace the Drive connection during retry');
 const stem='ars-hardware_pos_ars-20261209-120000-000-'+'a'.repeat(32)+'-v2-with-uploads';
 const retry=()=>run(true,async()=>mode,unexpected,async()=>db,{recoverKeys:async()=>({})},async()=>current,
  async()=>null,unexpected,async()=>proof,()=>true,args=>discoverAccountRecoveryBackups({...args,now:()=>Date.parse('2026-12-10T00:00:00Z')}),async()=>{
   ++lists;
   if(lists===1)throw Error('offline');
   if(lists===3)db='changed';
   if(lists===5)proof='different';
   if(lists>=4)return [stem];
   return [];
  });
 const first=await retry();
 assert.equal(first.discovery.state,'discovery-unavailable');
 assert.equal(first.accountRecoveryCandidate,null);
 assert.deepEqual((await retry()).discovery,{state:'no-backups',operationalRecoveryAuthorized:false});
 await assert.rejects(retry(),/authorization changed/);
 const selected=await retry();
 assert.equal(selected.accountRecoveryCandidate.stem,stem);
 assert.equal(selected.discovery.operationalRecoveryAuthorized,false);
 assert.equal(selected.accountRecoveryCandidate.driveProof,'bound');
 await assert.rejects(retry(),/authorization changed/);
 current=false;
 await assert.rejects(retry(),/changed/);
 mode=false;
 await assert.rejects(retry(),/Refresh/);
 assert.equal(lists,5);
});

test('signing out during Google recovery invalidates the active operation',async()=>{
 const source=await read('server.ts');
 const route=source.slice(source.indexOf("app.post('/api/admin/cloud-account/:action'"));
 const begin=route.indexOf('const stillCurrent=async');
 const end=route.indexOf("if(action!=='status'",begin);
 assert.ok(begin>0&&end>begin);
 const owner={revision:'current',email:'owner@example.invalid'},account={id:'operator'};
 const build=Function('sessionId','accountBrokerEnabled','backupChangeObservationAllowed','cloudWizardAvailable','req','verifiedCloudOwner',
  'ownerEmailAccount','account','pool','owner','getAuthRevision','authRevision',route.slice(begin,end)+';return stillCurrent;');
 let signedIn=true;
 const pool={query:async(sql,args)=>{
  assert.match(sql,/revoked_at IS NULL AND expires_at>NOW/);
  assert.deepEqual(args,['session',account.id]);
  return {rowCount:signedIn?1:0};
 }};
 const active=build('session',()=>true,()=>true,()=>true,{},async()=>owner,()=>account,account,pool,owner,()=>1,1);
 assert.equal(await active(),true);
 signedIn=false;
 assert.equal(await active(),false);
});

test('phone recovery needs an explicit TEST opt-in and the dedicated staging service throughout',()=>{
 const origin='https://ars-account-broker-staging.e2145286.workers.dev';
 const build={arsWindowsTestMailProtocol:'staging-owner-v1'};
 const env={ARS_LISTEN_HOST:'127.0.0.1',ARS_ACCOUNT_BROKER_ORIGIN:origin,ARS_ACCOUNT_BROKER_ENABLED:'true'};
 const profile=desktopRecoveryProfile(build,env);
 assert.equal(profile.registeredTestAllowed(),false);
 env.ARS_REGISTERED_RECOVERY_TEST='true';
 assert.equal(profile.registeredTestAllowed(),true);
 for(const [key,value] of Object.entries({ARS_REGISTERED_RECOVERY_TEST:'false',ARS_ACCOUNT_BROKER_ENABLED:'false',
  ARS_LISTEN_HOST:'0.0.0.0',ARS_MANAGED_MAIL_ORIGIN:origin,ARS_ACCOUNT_BROKER_ORIGIN:'https://other.example.org'})){
  const changed={...env,[key]:value};
  assert.ok(!desktopRecoveryProfile(build,changed)?.registeredTestAllowed());
  const active=desktopRecoveryProfile(build,env);
  const previous=env[key];
  env[key]=value;
  assert.equal(active.registeredTestAllowed(),false);
  if(previous===undefined)delete env[key];else env[key]=previous;
 }
 const prod=desktopRecoveryProfile({arsWindowsRecoveryProtocol:'production-recovery-v1',arsProductionWorkersSubdomain:'fixture'},
  {...env,ARS_ACCOUNT_BROKER_ORIGIN:''});
 assert.equal(prod.registeredTestAllowed(),false);
 assert.equal(desktopRecoveryProfile({...build,arsWindowsServiceReview:true},env),null);
});
