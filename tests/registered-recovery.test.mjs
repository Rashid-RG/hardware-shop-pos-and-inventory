import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {registeredFixture,registeredDrill} from './registered-recovery-fixture.mjs';
import {phoneCode} from '../cloud/account-broker/registered-recovery.mjs';
import {randomSecret} from '../cloud/account-broker/google-identity.mjs';

const keys={password:randomBytes(32).toString('hex'),salt:randomBytes(32).toString('hex'),driveAccountId:'fixture-drive'};
const recover=async(f,pc,requestId,overrides={})=>pc.client.recoverRegistered({requestId,expectedEmail:f.expectedEmail,otp:await f.otp(),...overrides});

test('six-digit RFC 6238 vector and seed validation',async()=>{
 assert.equal(await phoneCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',1),'287082');
 await assert.rejects(phoneCode('invalid',1));
});
test('setup is opt-in, protected by a dedicated secret and an active original device, and immutable',async t=>{
 const f=await registeredFixture(t);
 const secret=f.env.REGISTERED_RECOVERY_KEY;
 delete f.env.REGISTERED_RECOVERY_KEY;
 await assert.rejects(f.enroll(keys));
 f.env.REGISTERED_RECOVERY_KEY=secret;
 f.env.REGISTERED_RECOVERY_TEST='false';
 await assert.rejects(f.enroll(keys));
 f.env.REGISTERED_RECOVERY_TEST='true';
 await assert.rejects(f.enroll({...keys,otp:'wrong'}));
 assert.equal((await f.enroll(keys)).enrolled,true);
 const record=f.db.prepare('SELECT * FROM registered_recovery').get();
 for(const value of [secret,f.seed,...Object.values(keys)])assert.ok(!JSON.stringify(record).includes(value));
 await assert.rejects(f.enroll({...keys,password:'a'.repeat(64)}));
 assert.deepEqual(f.db.prepare('SELECT * FROM registered_recovery').get(),record);
 f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 await assert.rejects(f.enroll(keys));
});
test('45 days after losing original credentials the correct account and phone grant discovery only once',async t=>{
 let clock=Date.now();
 t.mock.method(Date,'now',()=>clock);
 const f=await registeredFixture(t);
 await f.enroll(keys);
 f.loseOriginal();
 clock+=45*86400000;
 const pc=f.desktop(),bad=await pc.identify({sub:'wrong-subject'});
 await assert.rejects(recover(f,pc,bad));
 const id=await pc.identify();
 await assert.rejects(recover(f,pc,id,{expectedEmail:'other@example.com'}));
 const pending=pc.records.get('pending-'+id);
 const auth={deviceVerifier:pending.deviceVerifier,requestId:id,email:f.expectedEmail};
 assert.equal((await f.post('/v1/registered/check',auth)).status,403);
 assert.equal((await f.post('/v1/registered/recover',{...auth,deviceVerifier:randomSecret(),otp:await f.otp()})).status,403);
 const second=await pc.identify();
 const results=await Promise.allSettled([recover(f,pc,id),recover(f,pc,second)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const result=results.find(r=>r.status==='fulfilled').value;
 assert.deepEqual(result.keys,keys);
 const used=results[0].status==='fulfilled'?id:second;
 const check=await f.post('/v1/registered/check',{...auth,requestId:used,deviceVerifier:pc.records.get('pending-'+used).deviceVerifier});
 assert.equal(check.headers.get('cache-control'),'no-store');
 assert.deepEqual(Object.keys(await check.json()).sort(),['current','deviceAuthorized','email','ownerId','recoveryAuthorized']);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM registered_recovery_claims').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM authorized_devices WHERE revoked_at IS NULL').get().n,0);
 assert.ok([...pc.records.keys()].every(k=>k.startsWith('pending-')));
 await assert.rejects(recover(f,pc,await pc.identify()));
 clock+=30000;
 await assert.rejects(recover(f,pc,used));
 assert.equal(await result.check(),true);
 f.db.exec('UPDATE business_owners SET revision=revision+1');
 await assert.rejects(result.check());
 await assert.rejects(recover(f,pc,await pc.identify()));
});
test('owner attempts are bounded across fresh sessions, and expired sign-ins remain unusable',async t=>{
 let clock=Date.now();
 t.mock.method(Date,'now',()=>clock);
 const f=await registeredFixture(t),pc=f.desktop();
 await f.enroll(keys);
 const current=await f.otp(),previous=await f.otp(-1);
 const wrong=['000000','000001','000002'].find(v=>v!==current&&v!==previous);
 for(let n=0;n<5;n++)await assert.rejects(recover(f,pc,await pc.identify(),{otp:wrong}));
 const expired=await pc.identify();
 await assert.rejects(recover(f,pc,expired));
 assert.equal(f.db.prepare('SELECT attempts FROM registered_recovery').get().attempts,5);
 clock+=901000;
 await assert.rejects(recover(f,pc,expired));
 assert.deepEqual((await recover(f,pc,await pc.identify())).keys,keys);
});
test('the setup step cannot be reused, and a missing service key or damaged copy fails closed',async t=>{
 t.mock.method(Date,'now',()=>1800000000000);
 const f=await registeredFixture(t),pc=f.desktop();
 await f.enroll(keys);
 const id=await pc.identify();
 await assert.rejects(recover(f,pc,id,{otp:await f.otp(-1)}));
 const secret=f.env.REGISTERED_RECOVERY_KEY;
 f.env.REGISTERED_RECOVERY_KEY=randomSecret();
 await assert.rejects(recover(f,pc,id));
 f.env.REGISTERED_RECOVERY_KEY=secret;
 f.db.exec("UPDATE registered_recovery SET wrapped=substr(wrapped,1,45)||'!'||substr(wrapped,47)");
 await assert.rejects(recover(f,pc,id));
 assert.equal(f.db.prepare('SELECT count(*) n FROM registered_recovery_claims').get().n,0);
});
if(process.env.ARS_ENCRYPTED_REPLACEMENT_CI==='1')test('encrypted rclone replacement without original PC, device approval or manual backup keys',async()=>{
 const payload=randomBytes(8192);
 assert.deepEqual(await registeredDrill(payload,keys),payload);
});

import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {discoverAccountRecoveryBackups} from '../scripts/account-recovery-discovery.mjs';
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const route=source.slice(source.indexOf("app.post('/api/admin/cloud-account/:action'"),source.indexOf("app.get('/api/backup/cloud-reconnect'"));
async function runRoute(t,mode){
 const f=await registeredFixture(t),pc=f.desktop(),email=f.expectedEmail;
 const setup=mode==='setup'||mode==='consent';
 if(!setup){await f.enroll(keys);f.loseOriginal();}
 const requestId=await pc.identify();
 const body={currentPassword:'fixture',otp:await f.otp(),requestId,deviceId:f.deviceId,seed:f.seed,managedCopyConsent:mode!=='consent'};
 let handler,connected=false,listed=false;
 const context={
  app:{post:(_path,...args)=>{handler=args.at(-1);}},requireRole:()=>{},requireBusinessEmailOwner(){},accountBrokerLimiter(){},
  cloudWizardAvailable:()=>true,localCloudRecoveryAllowed:()=>true,manualBackupMode:()=>'windows-installed',
  backupChangeObservationAllowed:()=>true,accountBrokerEnabled:()=>true,accountIdValid:id=>[f.deviceId,requestId].includes(id),
  registeredRecoveryTest:()=>mode!=='disabled',accountOperation:false,manualBackupRunning:false,writerActivityEpoch:0,recoveryColdStart:false,
  accountPending:new Map([[requestId,{email,revision:1,authRevision:mode==='stale'?3:5,expiresAt:Math.floor(Date.now()/1000)+500}]]),
  ownerEmailAccount:()=>({id:'owner'}),verifiedCloudOwner:async()=>({email,revision:1}),getAuthRevision:()=>5,
  pool:{query:async()=>({rowCount:1})},bcrypt:{compare:async()=>mode!=='password'},
  recoveryOnlyConnection:async()=>connected,createWindowsAccountCredentialStore:()=>({}),accountRecoveryCandidate:null,
  accountBrokerOrigin:'fixture',process:{cwd:()=>'.'},backupRoot:'fixture',createAccountBrokerClient:()=>setup?f.first.client:pc.client,
  withVerifiedManagedRecoveryKeys:async({assertCurrent,work})=>{assert.ok(await assertCurrent());return work(keys);},
  readInstalledCloudSchedule:async()=>mode==='scheduled',freshDriveSetupStatus:async()=>({available:mode!=='occupied'}),
  activeBackupIdentity:async()=>({database:'fixture'}),verifyRecoveryDrive:async()=>{assert.ok(connected);return 'proof';},
  configureFreshDrive:async options=>{
   assert.equal(options.recoveryOnly,true);assert.equal(options.expectedOwnerEmail,email);
   assert.equal(options.expectedRecoveryAccountId,keys.driveAccountId);
   assert.equal(options.password,keys.password);assert.equal(options.salt,keys.salt);
   if(mode==='revoked')f.db.exec('UPDATE business_owners SET enabled=0');
   if(!await options.verifyRecoveryStillCurrent())throw Error();
   connected=true;
  },
  discoverAccountRecoveryBackups,listEncryptedRecoverySets:async()=>{listed=true;return ['ars-hardware_pos_ars-20251208-120000-000-'+'a'.repeat(32)+'-v2-with-uploads'];}
 };
 runInNewContext(stripTypeScriptTypes(route),context);
 const res={code:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.value=v;}};
 await handler({body,params:{action:setup?'register-phone':'recover-registered'},authSessionId:'fixture'},res);
 assert.equal(context.accountOperation,false);assert.equal(context.manualBackupRunning,false);
 assert.equal(res.headers['Cache-Control'],'no-store');
 for(const secret of [keys.password,keys.salt,keys.driveAccountId,f.seed,body.otp])assert.ok(!JSON.stringify(res.value).includes(secret));
 return {res,connected,listed};
}
test('installed route binds verified original and fresh sign-in to read-only discovery and never returns keys',async t=>{
 const setup=await runRoute(t,'setup');
 assert.equal(setup.res.value.enrolled,true);
 const {res,connected,listed}=await runRoute(t,'recover');
 assert.equal(res.code,200);assert.ok(connected&&listed);
 assert.equal(res.value.discovery.state,'candidate-found');
 assert.equal(res.value.operationalRecoveryAuthorized,false);
 for(const mode of ['password','stale','disabled','scheduled','occupied','consent','revoked']){
  const denied=await runRoute(t,mode);
  assert.ok(denied.res.code>=400,mode);assert.equal(denied.connected||denied.listed,false);
 }
});
test('an approved original PC can review admitted phone attempts and successful claims without opening the backup',async t=>{
 t.mock.method(Date,'now',()=>1800000000000);
 const f=await registeredFixture(t),pc=f.desktop();
 const inspect=async()=>(await f.first.client.inspectDevice({deviceId:f.deviceId,expectedEmail:f.expectedEmail})).phoneActivity;
 assert.equal(await inspect(),undefined);
 await f.enroll(keys);
 assert.deepEqual(await inspect(),{lastAttempt:null,lastClaim:null});
 const id=await pc.identify();
 await assert.rejects(recover(f,pc,id,{otp:await f.otp(-1)}));
 assert.deepEqual(await inspect(),{lastAttempt:1800000000,lastClaim:null});
 await recover(f,pc,id);
 assert.deepEqual(await inspect(),{lastAttempt:1800000000,lastClaim:1800000000});
 f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 await assert.rejects(inspect());
});
