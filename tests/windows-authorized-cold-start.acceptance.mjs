// Positive recovery-engine acceptance only. Never run against installed shop
// data. The alternate executable is generated only inside the runner's private
// fixture, is never signed/packaged, and is removed on completion.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash,randomUUID,generateKeyPairSync,sign,constants} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import {withMaintenanceSession} from '../scripts/database-maintenance-session.mjs';
import {withMaintenanceTableFence} from '../scripts/database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from '../scripts/desktop-exclusive-review.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,fingerprintRecoveryUploads} from '../scripts/uninstall-table-fingerprints.mjs';
import {observeRecoveryWriter,sameRecoveryWriter} from '../scripts/recovery-writer-identity.mjs';
import {verifyInstalledRelease,verifyRestartReadiness} from '../scripts/verify-installed-release-readiness.mjs';
import * as productionPolicy from '../scripts/writer-loss-closure-policy.mjs';
import {createWindowsNativeHost} from '../scripts/windows-installed-native-host.mjs';
import {makeSupportRequest,supportRequestDigest,supportApprovalPayload,verifyConfiguredSupportApproval} from '../scripts/writer-loss-support-approval.mjs';
const env=process.env;
assert.equal(process.platform,'win32');
assert.equal(env.GITHUB_ACTIONS,'true');
assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(env.RUNNER_OS,'Windows');
assert.equal(process.argv.length,4);
assert.equal(productionPolicy.writerLossClosureEnabled,false);
assert.equal(productionPolicy.interruptedReadinessLaunchEnabled,false);
assert.equal(productionPolicy.interruptedOperationalReleaseEnabled,false);
assert.equal(productionPolicy.liveIdleOperationalPublicationEnabled,true);
const root=fs.realpathSync(process.argv[3]),app=fs.realpathSync(process.argv[2]),temp=fs.realpathSync(env.RUNNER_TEMP);
assert.equal(path.dirname(root).toLowerCase(),temp.toLowerCase());
assert.match(path.basename(root),/^ars-native-smoke-[a-f0-9]{32}$/);
assert.equal(path.relative(root,app),'app');
const source=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const conn='postgresql://restore_admin@127.0.0.1:55433/hardware_pos_ars';
const createClient=()=>new pg.Client({connectionString:conn,connectionTimeoutMillis:5000,query_timeout:15000});
const h=b=>createHash('sha256').update(b).digest('hex');
const digestFile=p=>h(fs.readFileSync(p));
const save=(p,r)=>{const raw=JSON.stringify(r)+'\n';fs.writeFileSync(p,raw,{flag:'wx'});return h(raw);};
const local=path.join(root,'authorized-recovery-local');
const state=path.join(local,'RS Nextward','ARS Distributor'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime'),loc={platform:'win32',state,control,runtime};
const project=path.join(app,'ci-recovery-only-'+randomUUID()),dist=path.join(project,'dist');
const serverPath=path.join(dist,'server.cjs'),helperPath=path.join(project,'recovery-ci-only.mjs');
const originalServer=path.join(app,'dist','server.cjs'),originalDigest=digestFile(originalServer),policyPath=path.join(source,'scripts','writer-loss-closure-policy.mjs'),originalPolicyDigest=digestFile(policyPath);
const trustPath=path.join(source,'scripts','writer-loss-support-trust.mjs'),originalTrustDigest=digestFile(trustPath);
const previousRuntime=path.join(root,'desktop-writer-loss-local','RS Nextward','ARS Distributor','runtime');
const originalIncident=path.join(previousRuntime,'.ars-writer-loss.json'),originalDrain=path.join(previousRuntime,'.ars-writer-drain.json');
const originalIncidentDigest=digestFile(originalIncident),originalDrainDigest=digestFile(originalDrain);
const previous=JSON.parse(fs.readFileSync(originalIncident,'utf8'));
let child,exit,logs='',token;
const credentials={email:'positive-recovery-'+randomUUID()+'@example.invalid',password:randomUUID(),shopId:'shop-main'};
const fixtureJwt=randomUUID()+randomUUID();
const savedEnvironment={DATABASE_URL:env.DATABASE_URL,ARS_RUNTIME_ROOT:env.ARS_RUNTIME_ROOT,LOCALAPPDATA:env.LOCALAPPDATA,APPDATA:env.APPDATA};
async function request(endpoint,method='GET',body,expected=200){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:3000'+endpoint+(endpoint.includes('?')?'&':'?')+'shopId=shop-main',{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const text=await r.text();
 assert.equal(r.status,expected,endpoint+' HTTP status: '+text.slice(0,400));
 return JSON.parse(text);
}
async function waitForReady(version){
 for(let i=0;i<480;i++){
  if(child.exitCode!==null||child.signalCode!==null)throw Error('Recovery fixture exited: '+logs);
  try{return await verifyInstalledRelease(version,child.pid);}catch{}
  await delay(250);
 }
 throw Error('Recovery fixture readiness unavailable: '+logs);
}
try{
 // Mirror the normal installed upload tree before taking its protected fingerprint.
 for(const p of [dist,control,path.join(runtime,'uploads','products'),path.join(runtime,'uploads','shops'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
 fs.copyFileSync(path.join(app,'package.json'),path.join(project,'package.json'));
 fs.copyFileSync(path.join(app,'dist','index.html'),path.join(dist,'index.html'));
 // No on-disk source changes, no environment switch in production code.
 // The alternate policy is compile-time generated for this exact runner fixture.
 // Ephemeral independent test signer: private key stays in memory. The
 // real configured trust module is never written or included in the test key.
 const signer=generateKeyPairSync('rsa',{modulusLength:3072});
 const pem=signer.publicKey.export({type:'spki',format:'pem'}),pin=h(signer.publicKey.export({type:'spki',format:'der'}));
 const policy={name:'disposable-recovery-fixture-policy',setup(b){
  b.onLoad({filter:/writer-loss-support-trust\.mjs$/},args=>{
   if(path.resolve(args.path).toLowerCase()!==trustPath.toLowerCase())throw Error('Unexpected recovery trust module.');
   return {loader:'js',contents:'export const supportRecoveryPublicKey='+JSON.stringify(pem)+';\nexport const supportRecoveryKeyFingerprint='+JSON.stringify(pin)+';'};
  });
  b.onLoad({filter:/writer-loss-closure-policy\.mjs$/},args=>{
   if(path.resolve(args.path).toLowerCase()!==policyPath.toLowerCase())throw Error('Unexpected recovery policy module.');
   return {loader:'js',contents:[
    'const fixture = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_ENVIRONMENT === "github-hosted" && process.env.RUNNER_OS === "Windows" && process.env.DATABASE_URL === '+JSON.stringify(conn)+' && process.env.ARS_RUNTIME_ROOT === '+JSON.stringify(runtime)+';',
    'export const writerLossClosureEnabled = fixture;',
    'export const writerLossClosureBlocker = "Disposable recovery test only";',
    'export const interruptedReadinessLaunchEnabled = false;',
    'export const interruptedOperationalReleaseEnabled = false;',
    'export const liveFullOutageWriterTransferEnabled = false;',
    'export const allowLiveFullOutageWriterTransfer = () => false;',
    'export const liveIdleOperationalPublicationEnabled = false;',
    'export const allowLiveIdleOperationalPublication = () => false;'
   ].join('\n')};
  });
 }};
 const common={absWorkingDir:source,bundle:true,platform:'node',packages:'external',plugins:[policy],logLevel:'warning'};
 await build({...common,entryPoints:['server.ts'],format:'cjs',outfile:serverPath});
 await build({...common,stdin:{contents:"export {closeWriterLossIncident,authorizeWriterLossRestart,inspectWriterLossClosure,capturePendingWriterRestart} from './scripts/writer-loss-closure.mjs'; export {authorizeRecoveryColdStart,completeRecoveryColdStart,assertUnattemptedColdLaunch,observeSchemaTransactionReceipts} from './scripts/writer-loss-cold-start.mjs'; export {matchesConfiguredArchivedSupportReview} from './scripts/writer-loss-support-approval.mjs';",resolveDir:source,loader:'js'},format:'esm',outfile:helperPath});
 env.DATABASE_URL=conn;env.ARS_RUNTIME_ROOT=runtime;
 const recovery=await import(pathToFileURL(helperPath).href);
 const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
 const serverDigest=digestFile(serverPath),releaseDigest=h('disposable positive recovery '+serverDigest);
 assert.notEqual(serverDigest,originalDigest);
 fs.writeFileSync(path.join(runtime,'.env.local'),'DATABASE_URL='+conn+'\nJWT_SECRET='+fixtureJwt+'\n',{flag:'wx'});
 const configDigest=digestFile(path.join(runtime,'.env.local'));
 fs.writeFileSync(path.join(runtime,'uploads','preserved-ci.txt'),'synthetic upload',{flag:'wx'});
 const uploadHash=digestFile(path.join(runtime,'uploads','preserved-ci.txt'));
 // The previous native probe created the business tables and preserved these
 // two records after actual writer loss; add only a synthetic administrator.
 const seed=createClient();let db;
 try{
  await seed.connect();
  db=(await seed.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()")).rows[0];
  assert.equal(db.database,'hardware_pos_ars');
  assert.equal((await seed.query("SELECT quantity FROM products WHERE id='writer-loss-ci-product'")).rows[0].quantity,8);
  await seed.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Recovery CI Administrator','Super Admin',$3)",[randomUUID(),credentials.email,await bcrypt.hash(credentials.password,10)]);
 }finally{await seed.end();}
 const databaseBindingDigest=save(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,...db,port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'ci-only',endpoint:'npipe://ci-only'});
 const fixture=createClient();
 const baseline=await withMaintenanceSession(fixture,db.database,session=>withMaintenanceTableFence(fixture,session,fence=>withExclusiveDesktopReview(fixture,fence,async scope=>{
  const tables=await fingerprintPublicTables(fixture);
  await scope.assertActive();
  const recoveryCatalog=await fingerprintRecoveryCatalog(fixture,{schema:2});
  await scope.assertActive();
  const recoveryUploads=await fingerprintRecoveryUploads(path.join(runtime,'uploads'),scope);
  assert.equal(recoveryUploads.directoryCount,3,'Baseline must include both standard upload directories.');
  assert.equal(recoveryUploads.fileCount,1);
  await scope.assertActive();
  const entries=Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0);
  return {tableSetDigest:h(JSON.stringify(entries)),tableCount:entries.length,recoveryCatalog,recoveryUploads};
 })));
 // Use the real native owner thread and fixed Windows launcher mutex.
 // Only the registration and authorization evidence are synthetic.
 env.LOCALAPPDATA=local;env.APPDATA=local;
 const native=createWindowsNativeHost({loc,toolProject:source});
 await native.withMutex(async()=>{
 assert.equal(await native.assertMutex(),true);
 assert.equal(await native.assertStopped(),true);
 const contender=createWindowsNativeHost({loc,toolProject:source});
 let competingEntered=false;
 await assert.rejects(contender.withMutex(async()=>{competingEntered=true;}));
 assert.equal(competingEntered,false,'A competing lifecycle owner must not enter.');
 assert.equal(await native.assertMutex(),true);
 // Only the earlier review and backup inputs are synthetic. Archive copies
 // of the actual prior probe's marker and drain under the native mutex.
 const incidentDigest=originalIncidentDigest,folder=path.join(runtime,'writer-loss-closed',incidentDigest),reviewFolder=path.join(runtime,'writer-loss-evidence',incidentDigest);
 fs.mkdirSync(reviewFolder,{recursive:true});
 const files={};
 for(const [n,from] of [['.ars-writer-loss.json',originalIncident],['.ars-writer-drain.json',originalDrain]]){
  const p=path.join(runtime,n);fs.copyFileSync(from,p,fs.constants.COPYFILE_EXCL);files[n]=digestFile(p);
 }
 for(const n of ['.ars-writer-loss-review.json','.ars-recovery-request.json','.ars-reconciliation-evidence.json'])files[n]=save(path.join(runtime,n),{fixture:true,kind:n});
 const evidenceDigest=files['.ars-reconciliation-evidence.json'],finalBackupDigest=h('synthetic backup inventory');
 const supportRequest=makeSupportRequest({incidentDigest,evidenceDigest,archiveSha256:h('synthetic backup archive'),backupInventoryDigest:finalBackupDigest,releaseDigest,database:db,operator:{id:'synthetic-recovery-admin',revisionDigest:h('synthetic revision')}});
 const approval={schema:1,kind:'rs-nextward-recovery-review-approval',requestId:supportRequest.requestId,requestDigest:supportRequestDigest(supportRequest),decision:'approve-independent-review',reviewReference:'CI-RECOVERY-'+randomUUID(),issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString()};
 approval.signature=sign('sha256',supportApprovalPayload(approval),{key:signer.privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 assert.equal(verifyConfiguredSupportApproval(supportRequest,approval).state,'support-approval-denied','Production trust must reject the disposable signer.');
 const archivedReview={schema:1,kind:'signed-support-closure-review',incidentDigest,evidenceDigest,request:supportRequest,response:approval,signatureReviewDigest:h(JSON.stringify([supportRequestDigest(supportRequest),approval.signature])),recordedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false,accountingVerified:false};
 files['.ars-support-review.json']=save(path.join(runtime,'.ars-support-review.json'),archivedReview);
 const binding={schema:1,reviewMode:'signed-support',incidentDigest,reviewDigest:files['.ars-support-review.json'],reconciliationDigest:evidenceDigest,finalBackupDigest,releaseDigest,database:db};
 const reviewName='protected-review-'+randomUUID()+'.json',reviewDigest=save(path.join(reviewFolder,reviewName),{schema:1,fixture:true,closureBinding:binding});
 const release={project,version,digest:releaseDigest,serverDigest};
 const instancePath=path.join(control,'instance.json');
 const instanceDigest=save(instancePath,{schema:1,project,pid:previous.pid});
 const guardClient=createClient();
 const authorization=await withMaintenanceSession(guardClient,db.database,session=>withMaintenanceTableFence(guardClient,session,fence=>withExclusiveDesktopReview(guardClient,fence,async review=>{
  const scope={...review,assertActive:async()=>{await review.assertActive();return true;}};
  const protectedNow=async()=>await native.assertMutex()===true&&await scope.assertActive()===true&&
   digestFile(originalIncident)===originalIncidentDigest&&digestFile(originalDrain)===originalDrainDigest&&
   digestFile(serverPath)===serverDigest&&digestFile(path.join(reviewFolder,reviewName))===reviewDigest;
  const close=check=>recovery.closeWriterLossIncident(runtime,binding,scope,check,'CLOSE VERIFIED WRITER INCIDENT');
  await assert.rejects(close(async()=>false),/Recovery protection unavailable/);
  assert.equal(digestFile(path.join(runtime,'.ars-writer-loss.json')),incidentDigest);
  assert.equal(fs.existsSync(folder),false);
  const closed=await close(protectedNow);
  assert.equal(closed.startupHoldRetained,true);
  assert.equal(recovery.inspectWriterLossClosure(runtime).state,'closure-archive-matched');
  const decision=JSON.parse(fs.readFileSync(path.join(folder,'closure-decision.json'),'utf8'));
  assert.deepEqual(decision.files,files);
  assert.equal(recovery.matchesConfiguredArchivedSupportReview(archivedReview,binding,decision),true);
  assert.equal(recovery.matchesConfiguredArchivedSupportReview({...archivedReview,response:{...approval,reviewReference:'tampered'}},binding,decision),false);
  assert.equal(recovery.matchesConfiguredArchivedSupportReview(archivedReview,{...binding,releaseDigest:h('different release')},decision),false);
  const restart=digest=>recovery.authorizeWriterLossRestart(runtime,binding,release,previous.pid,scope,protectedNow,loc,'AUTHORIZE VERIFIED INCIDENT RESTART',{name:reviewName,digest});
  await assert.rejects(restart(h('unrelated proof')),/Review observation changed/);
  assert.equal(digestFile(instancePath),instanceDigest);
  assert.equal(fs.existsSync(path.join(runtime,'.ars-writer-recovery-pending.json')),true);
  return restart(reviewDigest);
 })));
 assert.equal(authorization.state,'restart-authorized');
 assert.equal(authorization.operationalReady,false);
 assert.equal(digestFile(path.join(folder,'previous-instance.json')),instanceDigest);
 assert.equal(fs.existsSync(instancePath),false);
 const {authorizationDigest}=authorization;
 const pendingPath=path.join(runtime,'.ars-writer-restart-pending.json');
 const pendingDigest=digestFile(pendingPath);
 const preflight={schema:1,kind:'writer-loss-protected-startup',incidentDigest,authorizationDigest,pendingDigest,releaseDigest,serverDigest,version,project,runtime,owner:{pid:process.pid,started:'fixture coordinator'},database:db,databaseBindingDigest,runtimeConfigDigest:configDigest,createdAt:new Date().toISOString(),activationAllowed:false,businessTrafficAllowed:false};
 const attemptDigest=h(JSON.stringify(preflight)+'\n');
 save(path.join(folder,'protected-startup-'+attemptDigest+'.json'),preflight);
 const spawnDigest=save(path.join(folder,'startup-spawn-'+attemptDigest+'.json'),{schema:1,kind:'writer-loss-startup-spawn',attemptDigest,authorizationDigest,pid:previous.pid,activationAllowed:false});
 const preflightDigest=save(path.join(folder,'startup-preflight-'+attemptDigest+'.json'),{schema:1,kind:'writer-loss-startup-preflight',incidentDigest,authorizationDigest,attemptDigest,spawnDigest,pid:previous.pid,releaseDigest,privatePreflightVerified:true,processExited:true,writerReclaimed:true,businessTrafficAllowed:false,operationalReady:false,recordedAt:new Date().toISOString()});
 const prepared={schema:1,kind:'writer-loss-operational-activation-prepared',incidentDigest,authorizationDigest,pendingDigest,reviewDigest,preflightDigest,attemptDigest,release,database:db,...baseline,backupInventoryDigest:binding.finalBackupDigest,childExited:true,writerReclaimed:true,recordedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false,operationalReady:false};
 const preparedDigest=save(path.join(folder,'operational-activation-prepared.json'),prepared);
 const marker=path.join(runtime,'.ars-writer-cold-start.json');
 // Exercise the real pending-to-cold transition under exclusive database
 // review. Prior review and preflight evidence remain fixture inputs.
 const pending=recovery.capturePendingWriterRestart(runtime,incidentDigest,authorizationDigest);
 const archivedPending=path.join(folder,'archived-restart-pending.json');
 const ownerCheck=()=>native.assertMutex();
 const gate=createClient();
 const coldDigest=await withMaintenanceSession(gate,db.database,session=>withMaintenanceTableFence(gate,session,fence=>withExclusiveDesktopReview(gate,fence,async review=>{
  const scope={...review,assertActive:async()=>{await review.assertActive();return true;}};
  const authorize=(record,check)=>recovery.authorizeRecoveryColdStart(loc,pending,authorization,record,scope,check);
  const stillPending=()=>{
   assert.equal(pending.assertCurrent(),true);
   assert.equal(digestFile(pendingPath),pendingDigest);
   assert.equal(fs.existsSync(archivedPending),false);
   assert.equal(fs.existsSync(marker),false);
  };
  await assert.rejects(authorize(prepared,async()=>false),/Cold-start protection lost/);
  stillPending();
  await assert.rejects(authorize({...prepared,tableCount:prepared.tableCount+1},ownerCheck),/Prepared authorization changed/);
  stillPending();
  const granted=await authorize(prepared,ownerCheck);
  assert.equal(granted.operationalReady,false);
  assert.equal(fs.existsSync(pendingPath),false);
  assert.equal(digestFile(archivedPending),pendingDigest);
  assert.equal(digestFile(marker),granted.coldStartAuthorizationDigest);
  assert.equal(JSON.parse(fs.readFileSync(marker,'utf8')).preparedDigest,preparedDigest);
  await assert.rejects(authorize(prepared,ownerCheck),/Unacknowledged restart required/);
  assert.equal(digestFile(marker),granted.coldStartAuthorizationDigest);
  return granted.coldStartAuthorizationDigest;
 })));
 assert.equal(recovery.assertUnattemptedColdLaunch(loc,authorizationDigest),true);
 const base=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|TEMP|TMP|USERPROFILE|HOME|COMSPEC|PATHEXT|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|GITHUB_ACTIONS|RUNNER_ENVIRONMENT|RUNNER_OS)$/i.test(k)));
 child=spawn(process.execPath,[serverPath],{cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...base,LOCALAPPDATA:local,APPDATA:local,ARS_RUNTIME_ROOT:runtime,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',DATABASE_URL:conn,JWT_SECRET:fixtureJwt}});
 exit=new Promise((resolve,reject)=>{child.once('exit',(code,signal)=>resolve({code,signal}));child.once('error',reject);});
 exit.catch(()=>{});
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs=(logs+b).slice(-16000);});
 const proof=await waitForReady(version);
 assert.equal(proof.recoveryColdStartDigest,coldDigest);
 assert.equal(proof.businessTrafficAllowed,false);
 assert.equal(proof.operationalReady,false);
 await assert.rejects(verifyInstalledRelease(version,child.pid,3000,{businessOnly:true}),/billing is locked/);
 await request('/api/auth/login','POST',credentials,503);
 const check=async()=>child.exitCode===null&&child.signalCode===null&&fs.existsSync(marker)&&await native.assertMutex()===true;
 const observeNativeReady=async()=>{assert.equal(await check(),true);await verifyInstalledRelease(version,child.pid);return {verified:true,pid:child.pid,version,digest:releaseDigest};};
 const observeReceipts=async(expected,receiptBinding,_baseline,_publish,writer)=>{
  const c=createClient();
  try{
   await c.connect();await c.query('BEGIN');
   const id=(await c.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()")).rows[0];
   assert.deepEqual(id,expected);
   assert.deepEqual(await observeRecoveryWriter(c,{expected:writer}),writer);
   const receipts=await recovery.observeSchemaTransactionReceipts(c,receiptBinding);
   assert.equal(receipts.committedStages,21);assert.equal(receipts.totalStages,21);
   assert.deepEqual(await recovery.observeSchemaTransactionReceipts(c,receiptBinding),receipts);
   const recoveryWriter=await observeRecoveryWriter(c,{expected:writer});
   assert.equal(sameRecoveryWriter(recoveryWriter,proof.recoveryWriter),true);
   await c.query('ROLLBACK');return {...receipts,recoveryWriter};
  }finally{await c.end();}
 };
 // Prove acknowledgement refuses a mismatched independent writer and retains
 // the original marker before the successful recovery on the same process.
 const retainedMarker=fs.readFileSync(marker);
 await assert.rejects(recovery.completeRecoveryColdStart(loc,authorization,await observeNativeReady(),check,observeNativeReady,async(...args)=>{
  const receipts=await observeReceipts(...args);
  return {...receipts,recoveryWriter:{...receipts.recoveryWriter,started:receipts.recoveryWriter.started+'-mismatch'}};
 }),/Independent recovery writer proof differs/);
 assert.deepEqual(fs.readFileSync(marker),retainedMarker);
 assert.equal(fs.existsSync(path.join(folder,'restart-result.json')),false);
 await request('/api/auth/login','POST',credentials,503);
 assert.equal(await native.assertMutex(),true);
 // Actual acknowledgement engine under the real launcher mutex, but with a
 // synthetic registration and fixture child-process observation.
 // Interrupt the second observation after durable acknowledgement but before
 // marker removal. A saved result alone must never indicate billing is open.
 const restartPath=path.join(folder,'restart-result.json');
 const mutexHeld=()=>native.assertMutex();
 await assert.rejects(recovery.completeRecoveryColdStart(loc,authorization,await observeNativeReady(),check,observeNativeReady,async(...args)=>{
  const receipts=await observeReceipts(...args);
  if(fs.existsSync(restartPath))throw Error('CI interruption after acknowledgement');
  return receipts;
 }),/CI interruption after acknowledgement/);
 const savedBytes=fs.readFileSync(restartPath);
 const savedResult=JSON.parse(savedBytes.toString('utf8'));
 assert.equal(savedResult.processId,child.pid);
 assert.deepEqual(fs.readFileSync(marker),retainedMarker);
 assert.equal((await verifyRestartReadiness(savedResult,mutexHeld)).state,'restart-readiness-unconfirmed');
 await request('/api/auth/login','POST',credentials,503);
 await request('/api/transactions','POST',{requestId:randomUUID()},503);
 const result=await recovery.completeRecoveryColdStart(loc,authorization,await observeNativeReady(),check,observeNativeReady,observeReceipts);
 assert.deepEqual(fs.readFileSync(restartPath),savedBytes);
 assert.deepEqual(result,savedResult);
 assert.equal(result.processId,child.pid);assert.equal(result.readinessObserved,true);
 assert.equal(fs.existsSync(marker),false);
 const ready=await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});
 assert.equal(ready.operationalReady,true);assert.equal(ready.businessTrafficAllowed,true);
 assert.equal(ready.restartAcknowledgement,h(savedBytes));
 const wrongResult={...result,authorizationDigest:h(Buffer.from('unrelated authorization'))};
 assert.equal((await verifyRestartReadiness(wrongResult,mutexHeld)).state,'restart-readiness-unconfirmed');
 assert.equal((await verifyRestartReadiness(result,async()=>false)).state,'restart-readiness-unconfirmed');
 const confirmed=await verifyRestartReadiness(result,mutexHeld);
 assert.equal(confirmed.state,'incident-restarted');
 assert.equal(confirmed.businessTrafficConfirmed,true);
 assert.equal(confirmed.processId,child.pid);
 token=(await request('/api/auth/login','POST',credentials)).token;assert.ok(token);
 const suffix=randomUUID();
 const product=await request('/api/products','POST',{name:'Recovery CI product '+suffix,sku:'RC-'+suffix,barcode:'RC-'+suffix,category:'Hardware',costPrice:50,sellingPrice:100,wholesalePrice:80,quantity:10,reorderLevel:2,description:'Synthetic recovery fixture'});
 const customer=await request('/api/customers','POST',{name:'Recovery CI customer '+suffix,creditLimit:100000});
 const rep=await request('/api/employees','POST',{name:'Recovery CI representative '+suffix,role:'Cashier',salary:0},201);
 const invoice={requestId:randomUUID(),cartItems:[{product:{id:product.id,name:product.name},quantity:2,discount:0}],customerId:customer.id,salesRepId:rep.id,paymentMethod:'Credit Account',discountAmount:0};
 const tx=await request('/api/transactions','POST',invoice);
 assert.ok(tx.id);assert.equal(Number(tx.subtotal),200);
 assert.equal((await request('/api/transactions','POST',invoice)).id,tx.id);
 const read=createClient();
 try{
  await read.connect();
  assert.equal(Number((await read.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),8);
  assert.equal(Number((await read.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(tx.total));
  assert.equal(Number((await read.query('SELECT count(*) FROM sales_transactions WHERE id=$1',[tx.id])).rows[0].count),1);
  // Retry a paid checkout with the same request, then attempt a conflicting
  // replay. Verify the persisted financial and inventory effects together.
  const drawer=await request('/api/financial-accounts','POST',{name:'Recovery cash '+suffix,kind:'Office Cash'},201);
  const cashSale={...invoice,requestId:randomUUID(),paymentMethod:'Cash',paymentStatus:'PAID',
   cashReceived:1000,destinationAccountId:drawer.id};
  const paid=await request('/api/transactions','POST',cashSale);
  assert.equal(paid.id,'tx-'+cashSale.requestId);
  assert.equal(paid.paymentStatus,'PAID');
  assert.equal((await request('/api/transactions','POST',cashSale)).id,paid.id);
  await request('/api/transactions','POST',{...cashSale,cashReceived:1100},409);
  const effects=(await read.query(`SELECT
   (SELECT count(*)::int FROM sales_transactions WHERE id=$1) AS invoices,
   (SELECT count(*)::int FROM ars_invoice_requests WHERE id=$1) AS requests,
   (SELECT count(*)::int FROM stock_logs WHERE reference_id=$1 AND product_id=$2) AS stock_events,
   (SELECT quantity FROM products WHERE id=$2) AS remaining,
   (SELECT credit_balance FROM customers WHERE id=$3) AS credit,
   count(*)::int AS payments, sum(amount) AS cash, min(account_id) AS destination
   FROM ars_financial_movements WHERE movement_kind='Invoice Payment' AND source_id=$1`,
   [paid.id,product.id,customer.id])).rows[0];
  assert.equal(effects.invoices,1);
  assert.equal(effects.requests,1);
  assert.equal(effects.stock_events,1);
  assert.equal(Number(effects.remaining),6);
  assert.equal(Number(effects.credit),Number(tx.total));
  assert.equal(effects.payments,1);
  assert.equal(effects.destination,drawer.id);
  assert.equal(Number(effects.cash),Number(paid.total));
  assert.equal(Number((await read.query("SELECT quantity FROM products WHERE id='writer-loss-ci-product'")).rows[0].quantity),8);
  assert.equal(Number((await read.query("SELECT credit_balance FROM customers WHERE id='writer-loss-ci-customer'")).rows[0].credit_balance),0);
 }finally{await read.end();}
 await request('/api/auth/logout','POST');token=undefined;
 assert.equal(digestFile(path.join(runtime,'uploads','preserved-ci.txt')),uploadHash);
 assert.equal(digestFile(originalIncident),originalIncidentDigest);
 assert.equal(digestFile(originalDrain),originalDrainDigest);
 assert.equal(await native.assertMutex(),true);
 console.log('Positive disposable recovery engine: real Windows launcher mutex and competing owner exclusion, 21 committed initialization stages, interrupted acknowledgement and retry, restart receipt verification, credit and cash invoice replay and ledger checks passed. Ephemeral RSA signed archived review verified; synthetic prior evidence, not installed native approval.');
 });
 assert.equal(await native.assertMutex(),false);
}finally{
 if(child&&child.exitCode===null&&child.signalCode===null)child.kill();
 if(exit)await exit;
 for(const [k,v] of Object.entries(savedEnvironment)){if(v===undefined)delete env[k];else env[k]=v;}
 fs.rmSync(project,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 assert.equal(digestFile(originalServer),originalDigest);
 assert.equal(digestFile(policyPath),originalPolicyDigest);
 assert.equal(digestFile(trustPath),originalTrustDigest);
 assert.equal(digestFile(originalIncident),originalIncidentDigest);
 assert.equal(digestFile(originalDrain),originalDrainDigest);
}
