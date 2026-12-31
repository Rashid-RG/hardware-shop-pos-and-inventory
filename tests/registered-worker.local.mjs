// Local-only Worker and D1 acceptance. Stage only the required public source
// files in a new directory. No account tokens, OAuth exchanges or cloud writes.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,copyFile,mkdir,rm} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {renderStagingConfig} from '../cloud/account-broker/prepare-staging-config.mjs';
import {randomSecret,sha256} from '../cloud/account-broker/google-identity.mjs';
import {phoneCode} from '../cloud/account-broker/registered-recovery.mjs';
import {openRecoveryKeys,sealRecoveryKeys} from '../cloud/account-broker/recovery-envelope.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Linux');
const bin=resolve(process.env.RUNNER_TEMP,'ars-worker-tools/node_modules/.bin/wrangler');
const sandbox=await mkdtemp(join(tmpdir(),'ars-worker-check-'));
const root=join(sandbox,'account-broker');
const source=new URL('../cloud/account-broker/',import.meta.url);
const env={PATH:process.env.PATH,HOME:sandbox,CI:'true',WRANGLER_SEND_METRICS:'false'};
const run=(...args)=>execFileSync(bin,args,{cwd:root,env,timeout:60000,stdio:['ignore','inherit','inherit']});
const write=(name,contents)=>writeFile(join(root,name),contents,{flag:'wx',mode:0o600});
let dev;
try{
 // Preserve the relative import in registered-recovery without staging service configs.
 await mkdir(root);
 await mkdir(join(sandbox,'production'));
 await copyFile(new URL('../production/boundary.mjs',source),join(sandbox,'production','boundary.mjs'));
 for(const name of ['worker.mjs','held-challenge.mjs','device-automation.mjs','registered-recovery.mjs','recovery-envelope.mjs','google-identity.mjs'])
  await copyFile(new URL(name,source),join(root,name));
 await mkdir(join(root,'migrations'));
 for(const file of ['0001_identity.sql','0002_device_approval.sql','0003_recovery_envelope.sql','0004_registered_recovery.sql','0005_device_automation_test.sql'])
  await copyFile(new URL('migrations/'+file,source),join(root,'migrations',file));
 const template=await readFile(new URL('wrangler.example.toml',source),'utf8');
 const origin='https://ars-account-broker-staging.fixture.workers.dev';
 const config=renderStagingConfig(template,{origin,clientId:'fixture.apps.googleusercontent.com',databaseId:randomUUID(),
  requestNamespace:'3761',sensitiveNamespace:'3762',registeredRecovery:true,deviceAutomation:true});
 await write('wrangler.toml',config);
 run('deploy','--dry-run','--outdir','bundle');
 run('d1','migrations','apply','DB','--local');
 run('d1','migrations','apply','DB','--local');
 const ownerId='owner-test',email='owner@example.org',deviceId=randomUUID(),deviceVerifier=randomSecret();
 const requestId=randomUUID(),replacement=randomSecret(),approval=await sha256(randomSecret());
 const now=Math.floor(Date.now()/1000);
 // Model the state after the two verified Google redirects. Separate tests
 // exercise the signed Google ID token, nonce and matching account checks.
 await write('fixture.sql',`
 INSERT INTO business_owners(owner_id,email,google_subject) VALUES('${ownerId}','${email}','test-subject');
 INSERT INTO device_approval_codes(approval_hash,request_id,owner_id,owner_revision,expires_at)
 VALUES('${approval}','original','${ownerId}',1,${now+600});
 INSERT INTO authorized_devices(device_id,request_id,owner_id,owner_revision,credential_hash,approval_hash,authorized_at,expires_at)
 VALUES('${deviceId}','original','${ownerId}',1,'${await sha256(deviceVerifier)}','${approval}',${now},${now+600});
 INSERT INTO test_renewal_permits(device_id,owner_id,owner_revision,valid_until)
 VALUES('${deviceId}','${ownerId}',1,${now+15552000});
 INSERT INTO device_signin_requests(request_id,device_challenge,state_hash,nonce,pkce_verifier,phase,created_at,expires_at,owner_id,owner_revision)
 VALUES('${requestId}','${await sha256(replacement)}','test-state','','','pending-approval',${now},${now+600},'${ownerId}',1);`);
 run('d1','execute','DB','--local','--file','fixture.sql');
 await write('.dev.vars','GOOGLE_CLIENT_SECRET='+randomSecret()+'\nREGISTERED_RECOVERY_KEY='+randomSecret()+'\n');
 // Only adapt the loopback URL and edge IP, leaving the actual Worker,
 // rate limit bindings, D1 tables and service checks intact.
 await write('loopback.mjs',`import worker from './worker.mjs';
 export default {async fetch(req,env){
  const url=new URL(req.url);
  const request=new Request(env.PUBLIC_ORIGIN+url.pathname,req);
  request.headers.set('CF-Connecting-IP','192.0.2.1');
  return worker.fetch(request,env);
 }};`);
 await write('local.toml',config.replace('main = "worker.mjs"','main = "loopback.mjs"'));
 dev=spawn(bin,['dev','--local','--config','local.toml','--ip','127.0.0.1','--port','18787'],{cwd:root,env,detached:true,stdio:['ignore','inherit','inherit']});
 const host='http://127.0.0.1:18787';
 for(let i=0;;i++){
  if(dev.exitCode!==null||i===100)throw Error('Loopback Worker unavailable.');
  const r=await fetch(host+'/unknown',{redirect:'error',signal:AbortSignal.timeout(1500)}).catch(()=>null);
  if(r){assert.equal(r.status,404);break;}
  await sleep(200);
 }
 async function post(action,data,status=200){
  const response=await fetch(host+'/v1/registered/'+action,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,status,action+' returned '+response.status);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const out=await response.json();
  if(status===200){assert.equal(out.deviceAuthorized,false);assert.equal(out.recoveryAuthorized,false);}
  else assert.deepEqual(Object.keys(out),['error']);
  return out;
 }
 const seed='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',step=()=>Math.floor(Date.now()/30000);
 const keys={password:randomBytes(32).toString('hex'),salt:randomBytes(32).toString('hex'),driveAccountId:'fixture-drive'};
 const recoveryCode=randomSecret(),envelope=await sealRecoveryKeys({ownerId,recoveryCode,...keys});
 const register={deviceId,deviceVerifier,email,seed,recoveryCode,envelope,otp:await phoneCode(seed,step()-1)};
 assert.equal((await post('enroll',register)).enrolled,true);
 await post('enroll',register,403);
 const auth={email,deviceVerifier:replacement,requestId};
 await post('check',auth,403);
 await post('recover',{...auth,otp:register.otp},403);
 const redeem={...auth,otp:await phoneCode(seed,step())};
 const copy=await post('recover',redeem);
 assert.deepEqual(await openRecoveryKeys(copy.envelope,{ownerId,recoveryCode:copy.recoveryCode}),keys);
 await post('recover',redeem,403);
 const result=await post('check',auth);
 assert.equal(result.current,true);
 assert.deepEqual(Object.keys(result).sort(),['current','deviceAuthorized','email','ownerId','recoveryAuthorized']);
 const renew=async()=>{
  const response=await fetch(host+'/v1/device/renew',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({deviceId,deviceVerifier,email,ownerId,expiresAt:now+600}),redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,200);
  return response.json();
 };
 const receipt=await renew();
 assert.equal(receipt.deviceId,deviceId);
 assert.equal(receipt.previousExpiry,now+600);
 assert.equal(receipt.recoveryAuthorized,false);
 assert.ok(receipt.expiresAt>now+600&&receipt.expiresAt<=Math.floor(Date.now()/1000)+30*86400);
 assert.deepEqual(await renew(),receipt);
 console.log('Local Worker and D1 passed device renewal, enrollment, readback, replay rejection, phone recovery and restricted claim checks.');
}finally{
 if(dev?.pid&&dev.exitCode===null){try{process.kill(-dev.pid,'SIGTERM');}catch{}}
 await rm(sandbox,{recursive:true,force:true,maxRetries:3});
}
