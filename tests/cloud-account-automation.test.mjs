import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {registeredFixture} from './registered-recovery-fixture.mjs';
import {inspectSetup,reviewFirstComputer,permitExistingComputer,stopRenewal} from '../cloud/account-broker/test-device-operator.mjs';
import {handleEdgeRequest} from '../cloud/account-broker/worker.mjs';
import {createAccountBrokerClient} from '../scripts/account-broker-client.mjs';
import {maintainDevice,effectiveDevice,withDeviceReceipts} from '../scripts/device-maintenance.mjs';
import {accountIdValid} from '../scripts/windows-account-credentials.mjs';
const load=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const day=86400,now=()=>Math.floor(Date.now()/1000);
async function setup(t){
 const f=await registeredFixture(t);
 f.db.exec(load('cloud/account-broker/migrations/0005_device_automation_test.sql'));
 f.env.DEVICE_AUTOMATION_TEST='true';
 return f;
}
test('code-free setup requires a matching Google identity and independent first-device decision',async t=>{
 const f=await setup(t),pc=f.desktop(),email='first@example.com',id=randomUUID();
 const request=await pc.identify({email},{setupEmail:email});
 assert.equal((await pc.client.status(request)).status,'under-review');
 await assert.rejects(pc.client.approve({requestId:request,expectedEmail:email}));
 const row=f.db.prepare(inspectSetup).get(request);
 // The fixture Google subject is already in use by the original TEST owner.
 assert.throws(()=>f.db.prepare(reviewFirstComputer).get('new-owner',id,request,email,row.setup_subject));
 assert.equal(f.db.prepare('SELECT count(*) n FROM reviewed_first_devices').get().n,0);
 assert.equal(f.db.prepare('SELECT count(*) n FROM authorized_devices').get().n,1);
});
test('reviewed setup has one receipt, never trusts email alone and leaves the old device intact',async t=>{
 const f=await setup(t),pc=f.desktop(),email='first@example.com',subject='new-owner-google-id',id=randomUUID();
 const request=await pc.identify({email,sub:subject},{setupEmail:email});
 assert.equal(f.db.prepare(inspectSetup).get(request).setup_subject,subject);
 assert.throws(()=>f.db.prepare(reviewFirstComputer).get('bad id',id,request,email,subject));
 assert.throws(()=>f.db.prepare(reviewFirstComputer).get('test','bad-id',request,email,subject));
 const approve=(mail=email,sub=subject)=>f.db.prepare(reviewFirstComputer).get('first-test',id,request,mail,sub);
 assert.equal(approve('wrong@example.com'),undefined);
 assert.equal(approve(email,'wrong'),undefined);
 assert.equal((await pc.client.status(request)).status,'under-review');
 assert.equal(approve().device_id,id);
 assert.equal(approve(),undefined);
 assert.equal((await pc.client.status(request)).status,'approved');
 const result=await pc.client.approve({requestId:request,expectedEmail:email});
 assert.equal(result.deviceId,id);
 assert.equal(result.ownerId,'first-test');
 assert.equal(result.envelopeExists,false);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM test_renewal_permits').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM registered_recovery_claims').get().n,0);
 assert.equal((await f.first.client.inspectDevice({deviceId:f.deviceId,expectedEmail:f.expectedEmail})).ownerId,'owner-1');
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM device_approval_codes WHERE consumed_at IS NULL').get().n,0);
});
test('expired setup, mismatched Google account and disabled automation cannot enroll',async t=>{
 const f=await setup(t),pc=f.desktop(),email='new@example.org';
 await pc.identify({email:'else@example.org',sub:'different'},{setupEmail:email,denyFixture:true});
 const request=await pc.identify({email,sub:'new-id'},{setupEmail:email});
 f.db.prepare('UPDATE device_signin_requests SET created_at=?,expires_at=? WHERE request_id=?').run(now()-601,now()-1,request);
 assert.equal(f.db.prepare(reviewFirstComputer).get('new',randomUUID(),request,email,'new-id'),undefined);
 assert.equal((await pc.client.status(request)).status,'expired');
 for(const changes of [{DEVICE_AUTOMATION_TEST:'false'},{SERVICE_ROLE:'account-recovery'},{REGISTERED_RECOVERY_TEST:'false'}]){
  const restore={...f.env};
  Object.assign(f.env,changes);
  await assert.rejects(pc.client.start({setupEmail:email}));
  for(const key in changes)delete f.env[key];
  Object.assign(f.env,restore);
 }
});
test('both rate limits apply to setup and renewal',async t=>{
 const f=await setup(t),yes={limit:async()=>({success:true})},no={limit:async()=>({success:false})};
 for(const action of ['setup','renew']){
  const send=(a,b)=>handleEdgeRequest(new Request(f.env.PUBLIC_ORIGIN+'/v1/device/'+action,{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json'},body:'{}'}),{...f.env,REQUEST_LIMIT:a,SENSITIVE_LIMIT:b});
  assert.equal((await send(yes,no)).status,429);
  assert.equal((await send(no,yes)).status,429);
  assert.equal((await send(yes,yes)).status,403);
 }
});
async function renewal(t,remaining=5){
 const f=await setup(t),id=f.deviceId,key='device-'+id,records=f.first.records,expiry=now()+remaining*day;
 const original={...records.get(key),expiresAt:expiry};
 records.set(key,original);
 f.db.prepare('UPDATE authorized_devices SET authorized_at=?,expires_at=? WHERE device_id=?').run(expiry-30*day,expiry,id);
 const permit=()=>f.db.prepare(permitExistingComputer).get(id,'owner-1',1,f.expectedEmail);
 const store=()=>withDeviceReceipts({
  read:async k=>records.get(k),
  write:async(k,v)=>{if(records.has(k))assert.deepEqual(records.get(k),v);records.set(k,v);},
  listDevices:async()=>[original],
  listLeases:async()=>[...records.values()].filter(r=>r.kind==='lease')
 });
 const args={deviceId:id,expectedEmail:f.expectedEmail};
 const run=async(lost=false,stillCurrent=async()=>true)=>{
  const local=store();
  const broker=createAccountBrokerClient({store:local,origin:f.env.PUBLIC_ORIGIN,stillCurrent,fetcher:async(url,opts)=>{
   const path=new URL(url).pathname,r=await f.send(path,opts);
   if(lost&&path.endsWith('/renew'))throw Error('Response lost');
   return r;
  }});
  return maintainDevice({store:local,broker,owner:{email:f.expectedEmail},origin:f.env.PUBLIC_ORIGIN,stillCurrent});
 };
 return {...f,run,id,key,original,records,expiry,permit,store,args};
}
test('renewal stays inside the seven-day window and needs an independent permit',async t=>{
 const early=await renewal(t,9);early.permit();
 assert.equal((await early.run()).renewed,false);
 const late=await renewal(t,-1);
 assert.equal(late.permit(),undefined);
 assert.equal((await late.run()).renewed,false);
 const f=await renewal(t);
 await assert.rejects(f.run());
 f.permit();
 await assert.rejects(f.run(false,async()=>false));
 assert.equal(f.db.prepare('SELECT count(*) n FROM test_device_renewals').get().n,0);
 const approved=await f.run();
 assert.equal(approved.renewed,true);
 assert.ok(approved.expiresAt<=now()+30*day&&approved.expiresAt>f.expiry);
 assert.equal(f.records.get(f.key),f.original);
 assert.equal((await f.store().listDevices())[0].expiresAt,approved.expiresAt);
 assert.equal((await f.run()).renewed,false);
});
test('a lost renewal response replays exactly one protected receipt without extending twice',async t=>{
 const f=await renewal(t);f.permit();
 await assert.rejects(f.run(true),/lost/);
 const before=f.db.prepare('SELECT * FROM test_device_renewals').get();
 assert.equal(f.records.has('lease-'+before.receipt_id),false);
 const result=await f.run();
 assert.equal(result.expiresAt,before.expires_at);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM test_device_renewals').get().n,1);
 const receipt=f.records.get('lease-'+before.receipt_id);
 assert.equal('deviceVerifier' in receipt,false);
 assert.throws(()=>effectiveDevice(f.original,[{...receipt,previousExpiry:receipt.previousExpiry-1}]));
 assert.equal(effectiveDevice(f.original,[{...receipt,ownerId:'different'}]).expiresAt,f.expiry);
});
test('revoked devices, disabled permits, old revisions, wrong identity and production bindings cannot renew',async t=>{
 for(const change of ['revoked','disabled','old','email','production','switch']){
  const f=await renewal(t);f.permit();
  if(change==='revoked')f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
  if(change==='disabled')f.db.prepare(stopRenewal).get(f.id,'owner-1',1);
  if(change==='old')f.db.exec('UPDATE business_owners SET revision=revision+1');
  if(change==='email')f.db.exec("UPDATE business_owners SET email='new@example.org'");
  if(change==='production')f.env.PRODUCTION_ENABLED='true';
  if(change==='switch')f.env.DEVICE_AUTOMATION_TEST='false';
  await assert.rejects(f.run());
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM test_device_renewals').get().n,0);
 }
});
test('renewal cannot exceed the independent permission expiry',async t=>{
 const f=await renewal(t);f.permit();
 const cap=f.expiry+day;
 f.db.prepare('UPDATE test_renewal_permits SET valid_until=?').run(cap);
 assert.equal((await f.run()).expiresAt,cap);
 await assert.rejects(f.run());
 assert.equal(f.db.prepare('SELECT count(*) n FROM test_device_renewals').get().n,1);
});

import {renderStagingConfig} from '../cloud/account-broker/prepare-staging-config.mjs';
import {scheduleDeviceMaintenance} from '../src/utils/deviceMaintenance.mjs';
test('automation requires a separate explicit staging selection',()=>{
 const template=load('cloud/account-broker/wrangler.example.toml');
 const args={origin:'https://staging.broker.test',clientId:'fixture.apps.googleusercontent.com',
  databaseId:randomUUID(),requestNamespace:'3761',sensitiveNamespace:'3762'};
 assert.throws(()=>renderStagingConfig(template,{...args,deviceAutomation:true}));
 args.registeredRecovery=true;
 assert.doesNotMatch(renderStagingConfig(template,args),/DEVICE_AUTOMATION_TEST/);
 assert.match(renderStagingConfig(template,{...args,deviceAutomation:true}),/DEVICE_AUTOMATION_TEST = "true"/);
 assert.throws(()=>renderStagingConfig(template+'\nDEVICE_AUTOMATION_TEST = "true"',args));
});
test('local setup requires fresh consent and the same still-active owner session through completion',async t=>{
 const f=await setup(t),pc=f.desktop(),email='first@example.com',sub='verified-first-account',deviceId=randomUUID();
 const source=load('server.ts');
 const route=source.slice(source.indexOf("app.post('/api/admin/cloud-account/:action'"),source.indexOf("app.get('/api/backup/cloud-reconnect'"));
 let handler,live=true,readOnly=false,testProfile=true;
 const ctx={app:{post:(_path,...args)=>{handler=args.at(-1);}},requireRole:()=>{},requireBusinessEmailOwner(){},accountBrokerLimiter(){},
  cloudWizardAvailable:()=>true,manualBackupMode:()=>'windows-installed',backupChangeObservationAllowed:()=>true,
  accountBrokerEnabled:()=>true,accountIdValid,registeredRecoveryTest:()=>testProfile,accountOperation:false,manualBackupRunning:false,
  recoveryColdStart:false,accountPending:new Map(),ownerEmailAccount:()=>({id:'owner'}),verifiedCloudOwner:async()=>({email,revision:1}),
  getAuthRevision:()=>5,pool:{query:async()=>({rowCount:live?1:0})},bcrypt:{compare:async p=>p==='fixture'},
  recoveryOnlyConnection:async()=>readOnly,createWindowsAccountCredentialStore:()=>({
   listDevices:async()=>[...pc.records.values()].filter(d=>d.kind==='device')
  }),accountBrokerOrigin:f.env.PUBLIC_ORIGIN,process:{cwd:()=>'.'},maintainDevice,
  createAccountBrokerClient:({stillCurrent})=>({...pc.client,
   start:async opts=>({requestId:await pc.identify({sub,email},opts),expiresAt:now()+600}),
   approve:async args=>{assert.equal(await stillCurrent(),true);return pc.client.approve(args);}
  })};
 runInNewContext(stripTypeScriptTypes(route),ctx);
 async function call(action,body,session='signed-in'){
  const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(v){this.value=v;}};
  await handler({body,params:{action},authSessionId:session},res);
  return res;
 }
 const consent={currentPassword:'fixture',confirmSetup:true};
 assert.equal((await call('setup',{confirmSetup:true})).code,401);
 assert.equal((await call('setup',{currentPassword:'fixture'})).code,409);
 testProfile=false;
 assert.equal((await call('setup',consent)).code,403);
 assert.equal((await call('maintain',{})).code,403);
 testProfile=true;
 const start=await call('setup',consent);
 assert.equal(start.code,200);
 const {requestId}=start.value,ref={requestId};
 assert.equal((await call('status',ref)).value.status,'under-review');
 assert.equal((await call('status',ref,'other')).code,403);
 assert.equal((await call('complete-setup',ref)).code,409);
 f.db.prepare(reviewFirstComputer).get('first-owner',deviceId,requestId,email,sub);
 assert.equal((await call('approve',{...ref,currentPassword:'fixture'})).code,403);
 assert.equal((await call('complete-setup',ref,'other')).code,409);
 assert.equal((await call('complete-setup',{...ref,approvalCode:'bad'})).code,409);
 live=false;
 assert.equal((await call('complete-setup',ref)).code,409);
 live=true;readOnly=true;
 assert.equal((await call('complete-setup',ref)).code,409);
 assert.equal((await call('maintain',{})).code,409);
 readOnly=false;
 assert.equal(pc.records.has('device-'+deviceId),false);
 const result=await call('complete-setup',ref);
 assert.equal(result.code,200);
 assert.equal(result.value.deviceId,deviceId);
 assert.equal(result.value.operationalRecoveryAuthorized,false);
 assert.equal('deviceVerifier' in result.value,false);
 assert.equal((await call('complete-setup',ref)).code,409);
 assert.equal((await call('setup',consent)).code,409);
 assert.equal((await call('maintain',{deviceId})).code,409);
 assert.equal((await call('maintain',{})).value.renewed,false);
});

import {installedTestReconnect,desktopRecoveryProfile} from '../scripts/desktop-recovery-profile.mjs';
import {verifiedDeviceHost} from '../scripts/native-device-store.mjs';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

test('relaunch uses an installed TEST registration without persisting switches or overriding a deliberate disable',()=>{
 const build=JSON.parse(load('package.json'));
 const env={ARS_LISTEN_HOST:'127.0.0.1'};
 let ready=false,saved=false;
 const guards={installed:()=>ready,hasRegistration:()=>saved};
 const open=()=>desktopRecoveryProfile(build,env)??installedTestReconnect(build,env,guards);
 const a=open();
 assert.equal(a.allowed(),false);
 ready=true;
 assert.equal(a.allowed(),false);
 saved=true;
 assert.equal(a.registeredTestAllowed(),true);
 const second=open();
 assert.equal(second.origin,'https://ars-account-broker-staging.e2145286.workers.dev');
 assert.equal(second.allowed(),true);
 assert.deepEqual(env,{ARS_LISTEN_HOST:'127.0.0.1'});
 for(const [key,value] of Object.entries({ARS_ACCOUNT_BROKER_ENABLED:'false',ARS_REGISTERED_RECOVERY_TEST:'false',
   ARS_ACCOUNT_BROKER_ORIGIN:'https://other.invalid',ARS_MANAGED_MAIL_ORIGIN:second.origin,ARS_LISTEN_HOST:'0.0.0.0'})){
  const old=env[key];
  env[key]=value;
  assert.equal(open(),null);assert.equal(a.allowed(),false);
  if(old===undefined)delete env[key];else env[key]=old;
 }
 for(const key of ['arsWindowsInvoiceProtocol','arsWindowsServiceReview','arsProductionWorkersSubdomain','arsWindowsRecoveryProtocol','arsWindowsPreparedRuntime','arsWindowsTestMailProtocol'])
  assert.equal(installedTestReconnect({...build,[key]:'production'},env,guards),null);
 assert.equal(installedTestReconnect(build,env,{...guards,hasRegistration(){throw Error();}}).allowed(),false);
 ready=false;assert.equal(second.allowed(),false);
 ready=true;saved=false;assert.equal(second.allowed(),false);
});
test('a normal wake actually contacts the service, detects revocation and never renews early',async t=>{
 const f=await renewal(t,15);
 assert.deepEqual(await f.run(),{connected:true,renewed:false});
 assert.equal(f.db.prepare('SELECT count(*) n FROM test_device_renewals').get().n,0);
 f.db.prepare('UPDATE authorized_devices SET revoked_at=? WHERE device_id=?').run(now(),f.id);
 await assert.rejects(f.run());
 assert.equal(f.records.get(f.key),f.original);
});
test('no suitable device, multiple matching devices or changed session cannot report connected',async t=>{
 const f=await renewal(t,13);
 const d=f.original;
 for(const devices of [[],[d,{...d,id:randomUUID()}],[{...d,origin:'https://wrong.example'}],[{...d,email:'other@example.com'}],[{...d,expiresAt:now()-1}]]){
  const result=await maintainDevice({store:{listDevices:async()=>devices},broker:{},owner:{email:d.email},origin:d.origin,stillCurrent:async()=>true});
  assert.deepEqual(result,{renewed:false,connected:false});
 }
 let valid=true;
 await assert.rejects(maintainDevice({store:f.store(),owner:{email:d.email},origin:d.origin,
  stillCurrent:async()=>valid,broker:{inspectDevice:async()=>{valid=false;return {...d,deviceId:d.id};}}}));
});
test('native reconnect rejects a missing host or one that differs from its packaged manifest',async t=>{
 const project=await realpath(await mkdtemp(join(tmpdir(),'ars-native-check-')));
 t.after(()=>rm(project,{recursive:true,force:true}));
 const key='installer-runtime/desktop-host/ARS-Distributors.exe',exe=join(project,key);
 await mkdir(join(project,'installer-runtime','desktop-host'),{recursive:true});
 await assert.rejects(verifiedDeviceHost(project));
 const sha256=createHash('sha256').update('fixture').digest('hex');
 await writeFile(join(project,'PILOT-FILES.json'),JSON.stringify({[key]:{sha256}}));
 await assert.rejects(verifiedDeviceHost(project));
 await writeFile(exe,'fixture');
 assert.equal(await verifiedDeviceHost(project),exe);
 await writeFile(exe,'changed');
 await assert.rejects(verifiedDeviceHost(project));
});
function scheduler(){
 let clock=0,id=0;
 const doc=new EventTarget(),host=new EventTarget(),requests=[],timers=new Map(),events=[];
 Object.assign(host,{navigator:{onLine:true},setTimeout(fn,delay){timers.set(++id,{fn,at:clock+delay});return id;},clearTimeout(k){timers.delete(k);}});
 for(const e of ['ars-device-renewed','ars-recovery-connected'])host.addEventListener(e,()=>events.push(e));
 const state={enabled:true,renewed:false,connected:true};
 const send=async(path,opts)=>{
  requests.push({path,opts});
  if(state.send)return state.send(path,opts);
  if(state.down)throw Error('offline');
  return Response.json(path.endsWith('/maintenance-status')?{enabled:state.enabled,retry:state.retry}:{renewed:state.renewed,connected:state.connected});
 };
 function advance(ms){
  clock+=ms;
  const calls=[];
  for(const [k,{fn,at}] of [...timers])if(timers.has(k)&&at<=clock){timers.delete(k);calls.push(fn());}
  return Promise.all(calls);
 }
 const start=()=>scheduleDeviceMaintenance({token:'fixture',host,doc,clock:()=>clock,send});
 return {host,doc,start,advance,requests,events,state,timers};
}
test('online recovery bypasses the healthy timer, coalesces events and only submits an empty maintenance request',async()=>{
 const s=scheduler(),stop=s.start();
 await s.advance(2000);
 assert.deepEqual(s.events,['ars-recovery-connected']);
 await s.advance(3600000);assert.equal(s.requests.length,2);
 s.host.dispatchEvent(new Event('offline'));
 s.state.renewed=true;
 for(let i=0;i<4;i++)s.host.dispatchEvent(new Event('online'));
 await s.advance(1499);assert.equal(s.requests.length,2);
 await s.advance(1);assert.equal(s.requests.length,4);
 assert.deepEqual(s.events,['ars-recovery-connected','ars-device-renewed']);
 assert.deepEqual(s.requests.map(r=>r.path.split('/').pop()),['maintenance-status','maintain','maintenance-status','maintain']);
 assert.equal(s.requests.at(-1).opts.body,'{}');
 stop();assert.equal(s.timers.size,0);
});
test('offline, hidden and busy sessions do not write and transient failures back off',async()=>{
 const s=scheduler(),stop=s.start();
 s.doc.hidden=true;await s.advance(2000);assert.equal(s.requests.length,0);
 s.doc.hidden=false;s.host.navigator.onLine=false;s.doc.dispatchEvent(new Event('visibilitychange'));
 await s.advance(1000);assert.equal(s.requests.length,0);
 s.host.navigator.onLine=true;s.host.dispatchEvent(new Event('online'));
 s.state.enabled=false;s.state.retry=true;
 await s.advance(1500);assert.equal(s.requests.length,1);
 s.state.down=true;
 for(const delay of [15000,60000,300000,1800000]){
  const n=s.requests.length;
  await s.advance(delay-1);assert.equal(s.requests.length,n);
  await s.advance(1);assert.equal(s.requests.length,n+1);
 }
 s.state.down=false;s.state.enabled=true;
 await s.advance(1800000);assert.deepEqual(s.events,['ars-recovery-connected']);
 stop();
});
test('suspend, sign-out and a stalled connection discard late success and permit a fresh ready session',async()=>{
 for(const reason of ['ars-system-suspend','logout','timeout']){
  const s=scheduler(),stop=s.start();
  let resolve;
  const pending=new Promise(r=>{resolve=r;});
  s.state.send=path=>path.endsWith('/maintain')?pending:Response.json({enabled:true});
  const checking=s.advance(2000);
  await new Promise(r=>setImmediate(r));
  assert.equal(s.requests.length,2);
  s.host.dispatchEvent(new Event('online'));await s.advance(2000);
  assert.equal(s.requests.length,2);
  if(reason==='logout')stop();
  else if(reason==='timeout')await s.advance(60000);
  else s.host.dispatchEvent(new Event(reason));
  assert.equal(s.requests.at(-1).opts.signal?.aborted??false,false);
  resolve(Response.json({renewed:true,connected:true}));await checking;
  assert.deepEqual(s.events,[]);
  s.state.send=null;
  const end=reason==='timeout'?stop:s.start();
  await s.advance(reason==='timeout'?15000:2000);
  assert.deepEqual(s.events,['ars-recovery-connected']);
  end();assert.equal(s.timers.size,0);
 }
});

test('the desktop gate and maintenance route recover on a clean relaunch with only protected registration state',async t=>{
 const source=load('server.ts'),fixture=await renewal(t,18);
 const code=stripTypeScriptTypes(source.slice(source.indexOf('const recoveryProfile=desktopRecoveryProfile'),source.indexOf("app.get('/api/backup/cloud-reconnect'")));
 const origin='https://ars-account-broker-staging.e2145286.workers.dev';
 const device={...fixture.original,origin};
 const email=device.email;
 let present=true,healthy=true,external=true,probes=0;
 const launch=()=>{
  const routes=new Map(),register=(p,...args)=>routes.set(p,args.at(-1));
  const ctx={app:{get:register,post:register},rateLimit:()=>()=>{},requireRole:()=>{},requireBusinessEmailOwner(){},
   buildPackage:JSON.parse(load('package.json')),process:{platform:'win32',env:{ARS_LISTEN_HOST:'127.0.0.1'},cwd:()=>'.'},
   desktopRecoveryProfile,installedTestReconnect,testServiceBuild:true,IS_PRODUCTION:true,PORT:3000,
   runtimePaths:{get external(){return external;}},installedStartupLocations:()=>({state:'fixture'}),
   localRecoverySupported:()=>healthy,manualBackupMode:()=>'windows-installed',backupChangeObservationAllowed:()=>healthy,
   cloudWizardAvailable:()=>healthy,recoveryColdStart:false,manualBackupRunning:false,accountIdValid,
   ownerEmailAccount:()=>({id:'owner'}),verifiedCloudOwner:async()=>({email,revision:1}),getAuthRevision:()=>1,
   pool:{query:async()=>({rowCount:1})},recoveryOnlyConnection:async()=>false,
   path:{join:(...args)=>args.join('/')},fs:{lstatSync:()=>({isDirectory:()=>true,isSymbolicLink:()=>false}),
    realpathSync:x=>x,readdirSync:()=>present?['device-'+device.id+'.dpapi']:[]},
   withDeviceReceipts,maintainDevice,
   createWindowsAccountCredentialStore:(_,options)=>{
    assert.equal(options.nativeDevice,true);
    return {listDevices:async()=>[device],listLeases:async()=>[],read:async()=>device,write:async()=>assert.fail('unexpected write')};
   },
   createAccountBrokerClient:options=>createAccountBrokerClient({...options,fetcher:async(url,opts)=>{
    assert.equal(url,origin+'/v1/recovery/context');probes++;
    return fixture.send('/v1/recovery/context',opts);
   }})};
  runInNewContext(code,ctx);
  return async(action='maintenance-status')=>{
   const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(v){this.value=v;}};
   await routes.get('/api/admin/cloud-account/'+(action==='maintain'?':action':action))({body:{},params:{action},authSessionId:'current'},res);
   return res;
  };
 };
 for(let i=0;i<2;i++){
  const call=launch();
  assert.equal((await call()).value.enabled,true);
  assert.equal((await call('maintain')).value.connected,true);
  healthy=false;
  assert.equal((await call()).value.enabled,false);
  assert.equal((await call('maintain')).code,403);
  healthy=true;
  assert.equal((await call('maintain')).value.connected,true);
 }
 present=false;assert.equal((await launch()()).value.enabled,false);
 present=true;external=false;assert.equal((await launch()()).value.enabled,false);
 assert.equal(probes,4);
});

test('device check never abandons a sent POST or overlaps it after UI cleanup',async()=>{
 for(const reason of ['hide','offline','logout','timeout','ars-system-suspend']){
  const s=scheduler(),stop=s.start();
  let resolve;
  const pending=new Promise(r=>{resolve=r;});
  let aborted=false;
  s.state.send=(path,opts)=>{
   opts.signal?.addEventListener('abort',()=>{aborted=true;});
   return path.endsWith('/maintain')?pending:Response.json({enabled:true});
  };
  const checking=s.advance(2000);
  await new Promise(r=>setImmediate(r));
  assert.equal(s.requests.length,2);
  if(reason==='hide'){
   s.doc.hidden=true;s.doc.dispatchEvent(new Event('visibilitychange'));
   s.doc.hidden=false;s.doc.dispatchEvent(new Event('visibilitychange'));
  }else if(reason==='logout')stop();
  else if(reason==='timeout')await s.advance(60000);
  else s.host.dispatchEvent(new Event(reason));
  const end=['logout','ars-system-suspend'].includes(reason)?s.start():stop;
  await s.advance(31000);
  assert.equal(s.requests.length,2);
  assert.equal(aborted,false);
  resolve(Response.json({renewed:true,connected:true}));await checking;
  assert.deepEqual(s.events,[]);
  s.state.send=null;
  await s.advance(15000);
  assert.deepEqual(s.events,['ars-recovery-connected']);
  end();assert.equal(s.timers.size,0);
 }
});
test('a hidden window cannot start a POST from a late status check',async()=>{
 const s=scheduler(),stop=s.start();
 let resolve;
 const pending=new Promise(r=>{resolve=r;});
 s.state.send=()=>pending;
 const checking=s.advance(2000);
 s.doc.hidden=true;s.doc.dispatchEvent(new Event('visibilitychange'));
 resolve(Response.json({enabled:true}));await checking;
 assert.equal(s.requests.length,1);assert.deepEqual(s.events,[]);stop();
});

test('hiding the desktop during an accepted maintenance POST preserves the response and checkpoint', {timeout:10000},async t=>{
 const {createServer}=await import('node:http');
 const {createMutationAdmissionTracker,bindAdmittedDesktopResponse}=await import('../scripts/mutation-admission-evidence.mjs');
 const tracker=createMutationAdmissionTracker();
 const s=scheduler();
 let observe;
 const observed=new Promise(resolve=>{observe=resolve;});
 const server=createServer((req,res)=>{
  if(req.method==='GET')return res.end('{"enabled":true}');
  req.route={path:'/api/admin/cloud-account/:action'};
  tracker.queued(res);
  bindAdmittedDesktopResponse(res,tracker,category=>(ok,evidence)=>observe({category,ok,evidence}));
  tracker.admitted(res);
  req.on('end',()=>{
   s.doc.hidden=true;
   s.doc.dispatchEvent(new Event('visibilitychange'));
   // Return on a later turn to expose cancellation of the admitted POST.
   setTimeout(()=>res.end('{"renewed":false,"connected":true}'),40);
  });
  req.resume();
 });
 t.after(()=>{server.closeAllConnections();server.close();});
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 s.state.send=(url,opts)=>fetch('http://127.0.0.1:'+server.address().port+url,opts);
 const stop=s.start();
 t.after(stop);
 await s.advance(2000);
 assert.deepEqual(await observed,{category:'request',ok:true,evidence:undefined});
 assert.equal(s.requests.length,2);
 assert.equal(s.requests.at(-1).path,'/api/admin/cloud-account/maintain');
 assert.deepEqual(s.events,[]);
});

test('a stalled status read cannot strand automatic reconnect or release a newer maintenance POST',async()=>{
 for(const cause of ['timeout','ars-system-suspend','offline','logout']){
  const s=scheduler(),stop=s.start();
  let finishRead,finishPost;
  const stalled=new Promise(resolve=>{finishRead=resolve;});
  const pending=new Promise(resolve=>{finishPost=resolve;});
  // Simulate a transport that delivers a buffered body even after cancellation.
  s.state.send=()=>({ok:true,json:()=>stalled});
  const old=s.advance(2000);
  await new Promise(resolve=>setImmediate(resolve));
  if(cause==='timeout')await s.advance(60000);
  else if(cause==='logout')stop();
  else s.host.dispatchEvent(new Event(cause));
  assert.equal(s.requests[0].opts.signal?.aborted,true);
  if(cause==='offline')s.host.dispatchEvent(new Event('online'));
  const current=['logout','ars-system-suspend'].includes(cause)?s.start():stop;
  s.state.send=path=>path.endsWith('/maintain')?pending:Response.json({enabled:true});
  const fresh=s.advance(15000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.requests.length,3);
  finishRead({enabled:true});await old;
  current();
  const end=s.start();await s.advance(2000);
  assert.equal(s.requests.length,3,'old cleanup cannot free the new request');
  assert.equal(s.requests[2].opts.signal,undefined);
  finishPost(Response.json({renewed:true,connected:true}));await fresh;
  assert.deepEqual(s.events,[]);
  s.state.send=null;await s.advance(15000);
  assert.deepEqual(s.events,['ars-recovery-connected']);
  end();assert.equal(s.timers.size,0);
 }
});
