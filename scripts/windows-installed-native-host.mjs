// Windows native lifecycle client. No arbitrary command execution: the
// fixed private PowerShell worker owns the real named launcher mutex.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {lstat,realpath} from 'node:fs/promises';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const versionOk=v=>typeof v==='string'&&/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(v);
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
// Full installed-tree hashing is disk-bound: physical acceptance measured 306.95s.
// Keep a hard deadline, but allow slower shop PCs to complete every integrity check.
export const WINDOWS_RELEASE_REVIEW_TIMEOUT_MS=20*60*1000;
export function createWindowsNativeHost({loc,toolProject}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32'||typeof toolProject!=='string'||!isAbsolute(toolProject))throw Error('Installed Windows native host required.');
 let worker,channel,entered=false,tail=Promise.resolve();
 async function reviewRelease(project,version,role){
  if(!entered||!isAbsolute(project)||!versionOk(version)||!['previous','candidate'].includes(role))throw Error('Bound native release review required.');
  if((await call('assert-mutex')).locked!==true)throw Error('Native mutex unavailable.');
  const script=join(toolProject,'scripts','review-windows-installed-release.ps1'),root=process.env.SystemRoot;
  if(!root||!isAbsolute(root)||!same(await realpath(toolProject),toolProject)||!same(await realpath(script),script)||!(await lstat(script)).isFile())throw Error('Invalid release review source.');
  const exe=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
  if(!(await lstat(exe)).isFile())throw Error('Native PowerShell unavailable.');
  // A long hash/signature scan must not occupy the mutex owner's RPC queue.
  // The independent worker has no service/selection/DB mutation commands.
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
  return result;
 }
 async function start(){
  const script=join(toolProject,'scripts','windows-installed-update-native.ps1');
  if(!same(await realpath(toolProject),toolProject)||!same(await realpath(script),script)||!(await lstat(script)).isFile())throw Error('Invalid native host source.');
  const root=process.env.SystemRoot;
  if(!root||!isAbsolute(root))throw Error('Windows system directory unavailable.');
  const exe=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
  if(!(await lstat(exe)).isFile())throw Error('Native PowerShell unavailable.');
  const token=randomBytes(32).toString('hex');
  const child=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-SessionToken',token],{cwd:toolProject,windowsHide:true,stdio:['pipe','pipe','pipe']});
  worker=child;
  let pending,buffer='',failure,seq=0;
  const fail=error=>{if(!failure)failure=error;if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(failure);}child.stdin.destroy();};
  const exit=new Promise(resolve=>child.once('close',(code,signal)=>{fail(Error('Native Windows host closed.'));resolve({code,signal});}));
  child.once('error',fail);child.stdin.on('error',fail);child.stderr.resume();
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
   async close(){
    // EOF releases the mutex only when the owner has finished its current
    // native operation. Do not kill an in-progress graceful shutdown.
    child.stdin.end();
    let timer;try{return await Promise.race([exit,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Native mutex release unconfirmed.')),30000);})]);}finally{clearTimeout(timer);}
   }
  };
  const ready=await receive(0,30000);if(ready.locked!==true)throw Error('Native Windows mutex unavailable.');
 }
 const call=(...args)=>{
  if(!entered||!channel)throw Error('Native mutex scope unavailable.');
  // The heartbeat and foreground stage may both inspect the native mutex.
  // Keep the owner-thread protocol strictly sequential.
  const task=tail.then(()=>channel.request(...args));tail=task.catch(()=>{});return task;
 };
 return Object.freeze({
  async withMutex(work){
   if(entered||worker||typeof work!=='function')throw Error('Native Windows scope already used.');
   try{await start();entered=true;return await work();}
   finally{entered=false;await tail;if(channel)await channel.close();channel=undefined;worker=undefined;}
  },
  async assertMutex(){return entered&&(await call('assert-mutex')).locked===true;},
  async ensureMaintenanceShutdown({intent,previous,recover}){
   if(!idOk(intent?.id)||!hex(intent.previous)||!hex(intent.candidate)||previous?.digest!==intent.previous||!versionOk(previous.version)||!isAbsolute(previous.project)||typeof recover!=='boolean')throw Error('Bound Windows shutdown required.');
   return (await call('shutdown',{updateId:intent.id,previous:intent.previous,candidate:intent.candidate,project:previous.project,version:previous.version,recover},300000)).stopped===true;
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
   return call('compatibility-images',{previous,candidate,prepare},1200000);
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
  async restartAndVerify(release){
   if(!hex(release?.digest)||!hex(release.serverDigest)||!versionOk(release.version)||!isAbsolute(release.project))throw Error('Bound Windows restart required.');
   return call('restart',{project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest},360000);
  }
 });
}
