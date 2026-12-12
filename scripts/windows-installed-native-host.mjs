// Windows native lifecycle client. No arbitrary command execution: the
// fixed private PowerShell worker owns the real named launcher mutex.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {join,isAbsolute,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {migrationReviewWorkerArguments,assertMigrationReviewRequest,assertMigrationExecutionRequest} from './windows-coordinator-migration-host-policy.mjs';
import {assertMigrationExecutionAccepted,assertScopedMigrationAcceptance,validateMigrationExecutionConfirmation} from './windows-coordinator-migration-execution-policy.mjs';
import {lstat,realpath} from 'node:fs/promises';
import {assertManagedTest,managedTestVersion,managedTestPrevious,readManagedTestPreviousReceipt} from './windows-managed-test-transition-policy.mjs';
import {closeNativeWorker} from './windows-native-worker-close.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const versionOk=v=>typeof v==='string'&&/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(v);
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
// Full installed-tree hashing is disk-bound: physical acceptance measured 306.95s.
// Keep a hard deadline, but allow slower shop PCs to complete every integrity check.
export const WINDOWS_RELEASE_REVIEW_TIMEOUT_MS=20*60*1000;
export const WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS=40*60*1000;
export function createWindowsNativeHost({loc,toolProject,migrationReview,migrationExecution,acceptanceOnly=false,managedTest=false,onProgress=()=>{}}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32'||typeof toolProject!=='string'||!isAbsolute(toolProject))throw Error('Installed Windows native host required.');
 if(typeof onProgress!=='function')throw Error('Native progress callback required.');
 const report=stage=>{try{onProgress(stage);}catch{/* progress is observational */}};
 let managedPreviousReceipt;
 let worker,channel,entered=false,tail=Promise.resolve(),migrationObservation,migrationPair={},migrationTransactionId;
 if(managedTest){
  if(managedTest!==true||migrationReview!==undefined||migrationExecution!==undefined||acceptanceOnly)throw Error('Mixed managed test mode forbidden.');
  assertManagedTest({loc,toolProject,version:managedTestVersion});
  managedPreviousReceipt=readManagedTestPreviousReceipt(loc);
 }
 if(migrationExecution!==undefined){
  if(acceptanceOnly!==true)assertMigrationExecutionAccepted();
  else assertScopedMigrationAcceptance({loc,toolProject,version:migrationReview?.version});
  if(!migrationReview||typeof migrationExecution!=='string')throw Error('Verified migration scope required.');
  validateMigrationExecutionConfirmation(migrationExecution,migrationReview.recoveryId);
 }else if(acceptanceOnly)throw Error('Explicit scoped migration execution required.');
 // Only the explicit, non-authorizing migration review route may choose a
 // different worker. The original registered project remains the tool root.
 if(migrationReview!==undefined){
  if(!migrationReview||!isAbsolute(migrationReview.supportDirectory||'')||!/^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$/.test(migrationReview.version||'')||(migrationReview.recoveryId!==undefined&&!idOk(migrationReview.recoveryId)))throw Error('Exact migration review inputs required.');
  migrationReview=Object.freeze({version:migrationReview.version,supportDirectory:resolve(migrationReview.supportDirectory),recoveryId:migrationReview.recoveryId});
 }
 async function authenticateMigration(){
  if(managedTest){
   assertManagedTest({loc,toolProject,version:managedTestVersion});
   for(const name of ['NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])if(process.env[name])throw Error('Custom runtime environment requires review.');
   const project=join(loc.state,'prepared-releases',managedTestVersion);
   const script=join(toolProject,'scripts','review-windows-installed-release.ps1');
   if(!same(await realpath(script),script)||!(await lstat(script)).isFile())throw Error('Registered release verifier unavailable.');
   const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
   const {stdout}=await promisify(execFile)(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Project',project,'-Version',managedTestVersion,'-Role','candidate'],{cwd:toolProject,windowsHide:true,timeout:WINDOWS_RELEASE_REVIEW_TIMEOUT_MS,maxBuffer:65536});
   const r=JSON.parse(stdout.replace(/^\uFEFF/,''));
   if(r.schema!==1||r.activationAllowed!==false||r.provenance!=='signed-source-and-local-build'||!same(r.project,project)||r.version!==managedTestVersion||!hex(r.digest)||!hex(r.serverDigest))throw Error('Signed test toolkit review differs.');
   return Object.freeze({project,version:managedTestVersion,digest:r.digest,observation:Object.freeze({candidateDigest:r.digest,candidateServerDigest:r.serverDigest})});
  }
  if(!migrationReview)return null;
  if(inspectWindowsPermanentRegistration(loc,toolProject).mode!=='permanent')throw Error('Registered original required.');
  for(const name of ['NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])if(process.env[name])throw Error('Custom runtime environment requires review.');
  const recovering=migrationReview.recoveryId!==undefined;
  const bootstrap=join(fileURLToPath(new URL('./',import.meta.url)),recovering?'review-windows-coordinator-migration-recovery.ps1':'review-windows-coordinator-migration-candidate.ps1');
  if(!same(await realpath(bootstrap),bootstrap)||!(await lstat(bootstrap)).isFile())throw Error('Trusted development review unavailable.');
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const {stdout}=await promisify(execFile)(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',bootstrap,...(recovering?['-RecoveryId',migrationReview.recoveryId]:['-Version',migrationReview.version]),'-SupportDirectory',migrationReview.supportDirectory,...(!recovering&&acceptanceOnly===true?['-AcceptanceOnly']:[])],{cwd:toolProject,windowsHide:true,timeout:WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS,maxBuffer:65536});
  const r=JSON.parse(stdout.replace(/^\uFEFF/,''));
  const modeOk=recovering?r?.kind==='windows-coordinator-migration-recovery-toolkit-review'&&r.id===migrationReview.recoveryId&&r.retainedToolkitVerified===true&&r.currentOfferVerified===false:r?.kind==='windows-coordinator-migration-bound-review'&&(acceptanceOnly===true?r.acceptanceOnly===true&&r.scopedOfferVerified===true&&r.currentOfferVerified===false:r.currentOfferVerified===true&&r.acceptanceOnly!==true);
  if(r?.schema!==1||!modeOk||r.originalVersion!=='1.0.12'||r.candidateVersion!==migrationReview.version||r.originalIdentityVerified!==true||r.publisherTrustVerified!==true||r.databaseBindingVerified!==true||r.candidateVerified!==true||r.executionAllowed!==false||r.migrationAllowed!==false||r.activationAllowed!==false||!hex(r.candidateDigest)||!hex(r.payloadDigest))throw Error('Signed migration review not verified.');
  if(inspectWindowsPermanentRegistration(loc,toolProject).mode!=='permanent')throw Error('Registered original changed.');
  return Object.freeze({version:r.candidateVersion,digest:r.candidateDigest,project:join(loc.state,'prepared-releases',r.candidateVersion),observation:Object.freeze(r)});
 }
 async function reviewRelease(project,version,role){
  if(!entered||!isAbsolute(project)||!versionOk(version)||!['previous','candidate'].includes(role))throw Error('Bound native release review required.');
  if(managedTest){
   const wanted=role==='previous'?managedTestPrevious.version:managedTestVersion;
   if(version!==wanted||!same(project,join(loc.state,'prepared-releases',wanted)))throw Error('Managed test release review scope differs.');
  }
  if(migrationReview){
   const expected=role==='previous'?{project:toolProject,version:'1.0.12'}:{project:join(loc.state,'prepared-releases',migrationReview.version),version:migrationReview.version};
   if(!same(project,expected.project)||version!==expected.version)throw Error('Migration release review scope differs.');
  }
  if((await call('assert-mutex')).locked!==true)throw Error('Native mutex unavailable.');
  // The migration bootstrap has already authenticated the signed toolkit.
  // Ordinary installed updates keep their original registered verifier.
  const reviewRoot=migrationReview?join(loc.state,'prepared-releases',migrationReview.version):toolProject;
  const effectiveReviewRoot=managedTest?join(loc.state,'prepared-releases',managedTestVersion):reviewRoot;
  const script=join(effectiveReviewRoot,'scripts','review-windows-installed-release.ps1'),root=process.env.SystemRoot;
  if(!root||!isAbsolute(root)||!same(await realpath(toolProject),toolProject)||!same(await realpath(effectiveReviewRoot),effectiveReviewRoot)||!same(await realpath(script),script)||!(await lstat(script)).isFile())throw Error('Invalid release review source.');
  const exe=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
  if(!(await lstat(exe)).isFile())throw Error('Native PowerShell unavailable.');
  // A long hash/signature scan must not occupy the mutex owner's RPC queue.
  // The independent worker has no service/selection/DB mutation commands.
  if(migrationReview||managedTest)report('verifying-'+role+'-release');
  const result=await new Promise((resolve,reject)=>{
   const child=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Project',project,'-Version',version,'-Role',role],{cwd:toolProject,windowsHide:true,stdio:['ignore','pipe','pipe']});
   let output=[],bytes=0,failure=null;
   const abortReview=reason=>{if(!failure){failure=reason;child.kill();}};
   const timer=setTimeout(()=>abortReview('timeout'),WINDOWS_RELEASE_REVIEW_TIMEOUT_MS);
   child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){abortReview('output-limit');}else if(!failure)output.push(chunk);});
   child.stderr.resume();
   child.once('error',error=>{clearTimeout(timer);reject(error);});
   child.once('close',(code,signal)=>{
    clearTimeout(timer);
    if(failure==='timeout'){reject(Object.assign(Error('Read-only native release review timed out.'),{code:'ARS-REVIEW-TIMEOUT'}));return;}
    if(failure==='output-limit'){reject(Object.assign(Error('Native release review response exceeds limit.'),{code:'ARS-REVIEW-OUTPUT-LIMIT'}));return;}
    if(code!==0||signal){reject(Object.assign(Error('Read-only native release review failed.'),{code:'ARS-REVIEW-FAILED'}));return;}
    try{resolve(JSON.parse(Buffer.concat(output).toString('utf8').replace(/^\uFEFF/,'')));}catch{reject(Error('Invalid native release review response.'));}
   });
  });
  if(!entered||(await call('assert-mutex')).locked!==true)throw Error('Native mutex lost during release review.');
  if(migrationReview||managedTest){
   if(managedTest&&role==='previous'&&Object.keys(managedPreviousReceipt).some(k=>result?.[k]!==managedPreviousReceipt[k]))throw Error('Exact previous test release differs.');
   if(result?.schema!==1||result.activationAllowed!==false||!same(result.project||'',project)||result.version!==version||!hex(result.digest)||!hex(result.serverDigest)||(role==='candidate'&&(result.digest!==migrationObservation?.candidateDigest||result.serverDigest!==migrationObservation?.candidateServerDigest)))throw Error('Migration release identity differs.');
   const prior=migrationPair[role];
   if(prior&&['project','version','digest','serverDigest'].some(k=>prior[k]!==result[k]))throw Error('Migration release changed.');
   migrationPair[role]=Object.freeze({project:result.project,version:result.version,digest:result.digest,serverDigest:result.serverDigest});
  }
  if(migrationReview||managedTest)report(role+'-release-verified');
  return result;
 }
 async function start(){
  if(migrationReview||managedTest)report('authenticating-signed-migration-toolkit');
  const migration=await authenticateMigration();
  if(migration)report('starting-native-migration-worker');
  const workerRoot=migration?.project??toolProject;
  const script=join(workerRoot,'scripts','windows-installed-update-native.ps1');
  if(!same(await realpath(toolProject),toolProject)||!same(await realpath(workerRoot),workerRoot)||!same(await realpath(script),script)||!(await lstat(script)).isFile())throw Error('Invalid native host source.');
  const root=process.env.SystemRoot;
  if(!root||!isAbsolute(root))throw Error('Windows system directory unavailable.');
  const exe=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
  if(!(await lstat(exe)).isFile())throw Error('Native PowerShell unavailable.');
  const token=randomBytes(32).toString('hex');
  const migrationArgs=migration?migrationReviewWorkerArguments({original:toolProject,toolkitDigest:migration.digest}):[];
  if(managedTest)migrationArgs.push('-ManagedTestTransition');
  if(migrationExecution!==undefined)migrationArgs.push('-MigrationExecutionConfirmation',migrationExecution,...(acceptanceOnly===true?['-MigrationAcceptanceOnly']:[]),...(migrationReview.recoveryId?['-MigrationRecoveryId',migrationReview.recoveryId]:[]));
  const child=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-SessionToken',token,...migrationArgs],{cwd:toolProject,windowsHide:true,stdio:['pipe','pipe','pipe']});
  worker=child;
  let pending,buffer='',failure,seq=0,handshakeAccepted=false;
  const fail=error=>{if(!failure)failure=error;if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(failure);}child.stdin.destroy();};
  const exit=new Promise(resolve=>child.once('close',(code,signal)=>{fail(Error('Native Windows host closed.'));resolve({code,signal});}));
  child.once('error',fail);child.stdin.on('error',fail);
  // Only fixed stage identifiers, never raw exception text or private tokens.
  const stages=new Set(['checking-original-identity','checking-candidate-signature','checking-original-release','checking-recovery-binding','native-handshake-ready']);
  let diagnostic='';child.stderr.setEncoding('utf8');child.stderr.on('data',chunk=>{
   diagnostic+=chunk;let newline;while((newline=diagnostic.indexOf('\n'))>=0){const line=diagnostic.slice(0,newline).trim();diagnostic=diagnostic.slice(newline+1);if(migration&&line.startsWith('ARS_NATIVE_STAGE:')){const stage=line.slice(17);if(stages.has(stage))report(stage);}}
   if(diagnostic.length>4096)diagnostic='';
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
   if(failure)return;
   buffer+=chunk;
   if(buffer.length>65536){fail(Error('Native host response exceeds limit.'));return;}
   let newline;
   while((newline=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,newline).trim();buffer=buffer.slice(newline+1);
    try{
     const r=JSON.parse(line);
     if(!pending||r?.schema!==1||r.token!==token||r.id!==pending.id||!r.result||typeof r.result!=='object')throw Error('Native response binding mismatch.');
     const p=pending;pending=null;clearTimeout(p.timer);p.resolve(r.result);
    }catch(error){fail(error);return;}
   }
  });
  const receive=(id,timeout)=>new Promise((resolve,reject)=>{
   if(failure||pending){reject(failure||Error('Concurrent native operation.'));return;}
   pending={id,resolve,reject,timer:setTimeout(()=>fail(Error('Native Windows operation timed out.')),timeout)};
  });
  channel={
   async request(action,args={},timeout=30000){
    if(failure)throw failure;
    const id=++seq,response=receive(id,timeout);
    child.stdin.write(JSON.stringify({schema:1,token,id,action,...args})+'\n',error=>{if(error)fail(error);});
    return response;
   },
   async close(){return closeNativeWorker({child,exit,initializing:!handshakeAccepted});}
  };
  const ready=await receive(0,migration?WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS:30000);if(ready.locked!==true)throw Error('Native Windows mutex unavailable.');
  handshakeAccepted=true;if(migration)report('native-migration-handshake-verified');
  migrationObservation=migration?.observation;
  migrationTransactionId=migrationReview?.recoveryId;
 }
 const call=(...args)=>{
  if(!entered||!channel)throw Error('Native mutex scope unavailable.');
  if(managedTest){
   assertManagedTest({loc,toolProject,version:managedTestVersion});
   if(args[0]==='compatibility-images'){
    if(!migrationPair.previous||!migrationPair.candidate||!['previous','candidate'].every(k=>['project','version','digest','serverDigest'].every(f=>args[1]?.[k]?.[f]===migrationPair[k][f])))throw Error('Managed test images outside reviewed pair.');
   }else{
    assertMigrationExecutionRequest(args[0],args[1],{...migrationPair,transactionId:migrationTransactionId,managedTest:true,managedPreviousReceipt});
    if(args[0]==='shutdown')migrationTransactionId=args[1].updateId;
   }
  }else if(migrationExecution!==undefined){
   if(acceptanceOnly===true&&['shutdown','restart'].includes(args[0]))assertScopedMigrationAcceptance({loc,toolProject,version:migrationReview.version});
   assertMigrationExecutionRequest(args[0],args[1],{...migrationPair,recoveryId:migrationReview.recoveryId,transactionId:migrationTransactionId});
   if(args[0]==='shutdown')migrationTransactionId=args[1].updateId;
  }else if(migrationReview)assertMigrationReviewRequest(args[0],args[1]);
  // The heartbeat and foreground stage may both inspect the native mutex.
  // Keep the owner-thread protocol strictly sequential.
  const task=tail.then(()=>channel.request(...args));tail=task.catch(()=>{});return task;
 };
 return Object.freeze({
  async withMutex(work){
   if(entered||worker||typeof work!=='function')throw Error('Native Windows scope already used.');
   try{await start();entered=true;return await work();}
   finally{entered=false;await tail;if(channel)await channel.close();channel=undefined;worker=undefined;migrationObservation=undefined;migrationPair={};migrationTransactionId=undefined;}
  },
  async assertMutex(){return entered&&(await call('assert-mutex')).locked===true;},
  async authenticatedMigrationObservation(){if(!migrationObservation||await this.assertMutex()!==true)throw Error('Authenticated migration scope unavailable.');return migrationObservation;},
  async ensureMaintenanceShutdown({intent,previous,recover}){
   if(!idOk(intent?.id)||!hex(intent.previous)||!hex(intent.candidate)||previous?.digest!==intent.previous||!versionOk(previous.version)||!isAbsolute(previous.project)||typeof recover!=='boolean')throw Error('Bound Windows shutdown required.');
   return (await call('shutdown',{updateId:intent.id,previous:intent.previous,candidate:intent.candidate,project:previous.project,version:previous.version,recover},(migrationReview||managedTest)?WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS:300000)).stopped===true;
  },
  async assertRecoveryStopped(authorization){
   if(!entered||authorization?.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest))throw Error('Bound stopped recovery required.');
   return (await call('assert-stopped')).stopped===true;
  },
  async assertStopped(){return (await call('assert-stopped')).stopped===true;},
  async assertIncidentStopped(incident){
   if(!hex(incident?.incidentDigest)||!Number.isSafeInteger(incident.pid)||incident.pid<1)throw Error('Bound incident required.');
   const r=await call('assert-incident-stopped',{incidentDigest:incident.incidentDigest,pid:incident.pid});
   return r.stopped===true&&r.incidentDigest===incident.incidentDigest&&r.pid===incident.pid&&r.startupAllowed===false&&r.recoveryAllowed===false;
  },
  async assertNativeService(){return (await call('assert-service')).verified===true;},
  async observeNativeDatabase(){return call('database-identity',{},60000);},
  async observeRepairRuntime(){return call('repair-runtime-identity',{},60000);},
  async observeRepairDatabase(){return call('repair-database-identity',{},60000);},
  async reviewRepairPlan(folder){
   if(typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder))throw Error('Managed repair folder required.');
   return call('repair-plan-review',{folder},300000);
  },
  async verifyRepairBuilds(folder,{recover}={}){
   if(typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder)||typeof recover!=='boolean')throw Error('Explicit managed repair review required.');
   const result=await call('repair-staged-review',{folder,recover},300000);
   if(result.plan?.repairFolder!==folder||result.plan.kind!=='windows-repair-activation-plan'||result.plan.observationOnly!==true||!hex(result.candidateDigest)||result.nativeStartupVerified!==false||result.activationAllowed!==false||
      ['fileSwitchAllowed','startupAllowed','activationAllowed','repairApplied','rollbackAllowed','continuousExclusionVerified','nativeHostRepairCertified'].some(k=>result.plan[k]!==false))throw Error('Invalid staged repair review result.');
   if(recover&&(result.recoveryAllowed!==false||!['previous','between','candidate'].includes(result.position)))throw Error('Invalid interrupted repair inventory.');
   return Object.freeze({plan:result.plan,candidateDigest:result.candidateDigest,...(recover?{position:result.position}:{})});
  },
  async reviewNativeRelease(project,version,role){return reviewRelease(project,version,role);},
  async prepareCompatibilityImages(previous,candidate,prepare){
   if(typeof prepare!=='boolean'||![previous,candidate].every(r=>hex(r?.digest)&&hex(r.serverDigest)&&versionOk(r.version)&&isAbsolute(r.project)))throw Error('Bound compatibility image request required.');
   return call('compatibility-images',{previous,candidate,prepare},(migrationReview||managedTest)?WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS:1200000);
  },
  async observeIncidentReady(authorization){
   const release=authorization?.release;
   if(authorization.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound incident readiness required.');
   return call('restart-incident',{incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest,observeOnly:true},60000);
  },
  async restartIncidentAndVerify(authorization){
   const release=authorization?.release;
   if(authorization.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound incident restart required.');
   return call('restart-incident',{incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest},360000);
  },
  async observeInterruptedReadinessOnly(authorization,preparationDigest){
   const release=authorization?.release;
   if(authorization?.state!=='restart-authorized'||!hex(preparationDigest)||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound readiness observation required.');
   return call('restart-incident',{incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest,preparationDigest,observeOnly:true},60000);
  },
  async launchInterruptedReadinessOnly(authorization,preparationDigest){
   const release=authorization?.release;
   if(authorization?.state!=='restart-authorized'||!hex(preparationDigest)||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound readiness preparation required.');
   return call('restart-incident',{incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest,preparationDigest},360000);
  },
  async restartCloudAndVerify(release,authorizationDigest){
   if(!entered||!hex(authorizationDigest)||!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound Windows cloud restart required.');
   const r=await call('restart-cloud',{project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest,authorizationDigest},360000);
   if(r.verified!==true||r.version!==release.version||r.digest!==release.digest||!Number.isSafeInteger(r.pid)||r.pid<1)throw Error('Cloud operational readiness unconfirmed.');
   return r;
  },
  async restartAndVerify(release,{id}={}){
   if(!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound Windows restart required.');
   return call('restart',{project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest,...(migrationExecution!==undefined||managedTest?{updateId:id}:{})},360000);
  }
 });
}
