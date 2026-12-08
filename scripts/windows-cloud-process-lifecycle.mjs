// Private readiness-only cloud process lifecycle. The caller owns the native
// mutex, cluster-level connection admission and database handoff gate.
// Never opens database connections for business traffic or clears a hold.
import {join} from 'node:path';
import {open,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {captureCloudStartupEvidence,recordCloudStartupAttempt} from './windows-cloud-startup-evidence.mjs';
import {launchProtectedProcess,ProtectedChildExitUnconfirmedError} from './installed-protected-process.mjs';
import {processDefinitelyAbsent} from './installed-process-recovery.mjs';
import {verifyInstalledRelease} from './verify-installed-release-readiness.mjs';
import {windowsCloudCandidateNames} from './windows-cloud-candidate-stage.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pidOk=x=>Number.isSafeInteger(x)&&x>0&&x<=2147483647;
const digest=b=>createHash('sha256').update(b).digest('hex');
const parse=b=>JSON.parse(b.toString('utf8'));
const equalDb=(a,b)=>a&&b&&['database','databaseOid','systemIdentifier'].every(k=>a[k]===b[k]);
const attemptName=r=>'cloud-startup-attempt-'+r+'.json';
const spawnName=r=>'cloud-startup-spawn-'+r+'.json';
const completionName=r=>'cloud-startup-stopped-'+r+'.json';
async function retain(path,value){
 const raw=Buffer.from(JSON.stringify(value)+'\n'),fd=await open(path,'wx',0o600);
 try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}
 if(!readBoundFile(path,65536).equals(raw))throw Error('Cloud process evidence publication unconfirmed.');
 return digest(raw);
}
export function validateCloudSpawn(attempt,spawn,attemptDigest){
 if(attempt?.kind!=='windows-cloud-protected-startup'||attempt.activationAllowed!==false||attempt.businessTrafficAllowed!==false||!hex(attempt.revision)||!hex(attemptDigest)||spawn?.schema!==1||spawn.kind!=='windows-cloud-protected-spawn'||spawn.recoveryId!==attempt.recoveryId||spawn.revision!==attempt.revision||spawn.terminalDigest!==attempt.terminalDigest||spawn.attemptDigest!==attemptDigest||spawn.releaseDigest!==attempt.releaseDigest||!pidOk(spawn.pid)||spawn.activationAllowed!==false||spawn.businessTrafficAllowed!==false)throw Error('Cloud protected spawn evidence differs.');
 return true;
}
export async function assertPriorCloudProcessesExited({folder,recoveryId,assertProtected,observeAbsent=processDefinitelyAbsent}={}){
 if(typeof assertProtected!=='function'||typeof observeAbsent!=='function'||await assertProtected()!==true)throw Error('Protected process review required.');
 windowsCloudCandidateNames(recoveryId);
 const list=async()=>(await readdir(folder)).filter(n=>/^cloud-startup-(attempt|spawn|stopped)-/i.test(n)).sort();
 const names=await list();
 if(names.length>192||names.some(n=>!/^cloud-startup-(attempt|spawn|stopped)-[a-f0-9]{64}\.json$/.test(n)))throw Error('Unknown cloud startup evidence.');
 const attempts=names.filter(n=>n.startsWith('cloud-startup-attempt-'));
 const reviewed=new Map();
 for(const n of attempts){
  const revision=n.slice('cloud-startup-attempt-'.length,-5),aRaw=readBoundFile(join(folder,n),65536),a=parse(aRaw);
  if(a.revision!==revision||a.recoveryId!==recoveryId||!names.includes(spawnName(revision)))throw Error('Incomplete prior cloud startup attempt requires review.');
  const sRaw=readBoundFile(join(folder,spawnName(revision)),65536),s=parse(sRaw);
  validateCloudSpawn(a,s,digest(aRaw));
  if(await observeAbsent(s.pid)!==true)throw Error('Prior cloud protected process exit unconfirmed.');
  reviewed.set(n,aRaw);reviewed.set(spawnName(revision),sRaw);
  if(names.includes(completionName(revision))){
   const raw=readBoundFile(join(folder,completionName(revision)),65536),r=parse(raw);
   if(r?.schema!==1||r.kind!=='windows-cloud-protected-stopped'||r.recoveryId!==recoveryId||r.revision!==revision||r.attemptDigest!==digest(aRaw)||r.spawnDigest!==digest(sRaw)||r.pid!==s.pid||r.processExited!==true||r.writerReclaimed!==true||r.businessTrafficAllowed!==false||r.operationalReady!==false)throw Error('Prior cloud startup completion differs.');
   reviewed.set(completionName(revision),raw);
  }
 }
 if(reviewed.size!==names.length||JSON.stringify(names)!==JSON.stringify(await list()))throw Error('Prior cloud process inventory changed.');
 for(const [n,raw] of reviewed)if(!readBoundFile(join(folder,n),65536).equals(raw))throw Error('Prior cloud process evidence changed.');
 for(const n of names.filter(n=>n.startsWith('cloud-startup-spawn-')))if(await observeAbsent(parse(reviewed.get(n)).pid)!==true)throw Error('Prior cloud process exit unconfirmed.');
 if(await assertProtected()!==true)throw Error('Protected process review lost.');
 return true;
}
export function createWindowsCloudProcessLifecycle({loc,native,database,recoveryId,release,assertCluster,verifyRelease}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32'||!hex(release?.digest)||!hex(release?.serverDigest)||typeof assertCluster!=='function'||typeof verifyRelease!=='function'||!['assertMutex','assertStopped'].every(k=>typeof native?.[k]==='function')||!['assertConfiguration','environmentForRelease','observeSession'].every(k=>typeof database?.[k]==='function'))throw Error('Bound Windows cloud process lifecycle required.');
 windowsCloudCandidateNames(recoveryId);
 const folder=join(loc.state,'cloud-recovery-rollback',recoveryId);
 let active=null,attempt=null,spawnDigest=null,attemptDigest=null,uncertainExit=false,readyProof=null,stoppedPid=null;
 const assertNative=async()=>await native.assertMutex()===true&&await assertCluster()===true&&await database.assertConfiguration()===true;
 const matches=b=>active&&b?.pid===active.binding.pid&&b.digest===active.binding.digest;
 const owns=a=>active&&a?.processPid===active.binding.pid&&a.digest===active.binding.digest;
 return Object.freeze({
  async authenticateChild(binding){if(!matches(binding))throw Error('Cloud child binding mismatch.');return active.authenticate(binding);},
  async verifyChildStopped(auth){if(!owns(auth)||await active.stopped(auth)!==true)return false;stoppedPid=active.binding.pid;active=null;return true;},
  async noProtectedChild(){return !active&&!uncertainExit;},
  async start(scope){
   if(active||uncertainExit||await assertNative()!==true||await native.assertStopped()!==true)throw Error('Protected cloud startup requires stopped application.');
   await assertPriorCloudProcessesExited({folder,recoveryId,assertProtected:assertNative});
   attempt=await recordCloudStartupAttempt(loc,{recoveryId,project:release.project,releaseDigest:release.digest,serverDigest:release.serverDigest,scope,assertNative,verifyRelease});
   if(attempt.version!==release.version||!equalDb(attempt.database,database.expected))throw Error('Cloud startup release or database differs.');
   const evidence=captureCloudStartupEvidence(loc,attempt);
   attemptDigest=digest(readBoundFile(join(folder,attemptName(attempt.revision)),65536));
   const env=await database.environmentForRelease();
   if(env.ARS_RUNTIME_ROOT!==attempt.runtime)throw Error('Cloud startup runtime differs.');
   const safeEnv=Object.fromEntries(Object.entries(env).filter(([k])=>!/^ARS_(INSTALLED_|REPAIR_|CI_|INCIDENT_|CLOUD_PROTECTED_STARTUP$|CLOUD_RECOVERY_ID$|CLOUD_STARTUP_REVISION$)/i.test(k)));
   try{
    active=await launchProtectedProcess({project:release.project,version:attempt.version,digest:release.digest,serverDigest:release.serverDigest,expected:database.expected,scope,port:3000,observeSession:database.observeSession,
     environment:{...safeEnv,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',ARS_RUNTIME_ROOT:attempt.runtime,ARS_CLOUD_PROTECTED_STARTUP:'1',ARS_CLOUD_RECOVERY_ID:recoveryId,ARS_CLOUD_STARTUP_REVISION:attempt.revision},
     verifyRelease:async binding=>evidence.assertCurrent()===true&&await assertNative()===true&&await verifyRelease(binding)===true,
     onSpawn:async child=>{
      if(await scope.assertActive()!==true||await assertNative()!==true)throw Error('Cloud spawn protection lost.');
      const record={schema:1,kind:'windows-cloud-protected-spawn',recoveryId,revision:attempt.revision,terminalDigest:attempt.terminalDigest,attemptDigest,releaseDigest:release.digest,pid:child.pid,activationAllowed:false,businessTrafficAllowed:false};
      validateCloudSpawn(attempt,record,attemptDigest);
      spawnDigest=await retain(join(folder,spawnName(attempt.revision)),record);
      return await scope.assertActive()===true&&await assertNative()===true;
     }});
   }catch(error){if(error instanceof ProtectedChildExitUnconfirmedError)uncertainExit=true;throw error;}
   await scope.transferToChild(active.binding,auth=>active.accept(auth));
   await scope.allowChildInitialization(auth=>active.acknowledge(auth));
   const proof=await active.ready();
   await verifyInstalledRelease(attempt.version,proof.pid,3000,{signal:scope.signal,protectedOnly:true});
   readyProof=Object.freeze({...proof,revision:attempt.revision,role:attempt.role,businessTrafficAllowed:false,operationalReady:false});
   return readyProof;
  },
  async stopAndReclaim(scope,proof){
   if(!matches(proof)||proof!==readyProof||await assertNative()!==true)throw Error('Cloud child readiness proof differs.');
   await active.ready();
   if(await active.stop(active.binding)!==true)throw Error('Cloud child shutdown unconfirmed.');
   await scope.reclaimAfterStop();
   if(active||uncertainExit||stoppedPid!==proof.pid||await native.assertStopped()!==true||await scope.assertActive()!==true||await assertNative()!==true)throw Error('Cloud writer reclaim or stopped application unconfirmed.');
   const record={schema:1,kind:'windows-cloud-protected-stopped',recoveryId,revision:attempt.revision,attemptDigest,spawnDigest,pid:proof.pid,processExited:true,writerReclaimed:true,protectedReadinessVerified:true,businessTrafficAllowed:false,operationalReady:false,startupAllowed:false};
   await retain(join(folder,completionName(attempt.revision)),record);
   if(await scope.assertActive()!==true||await assertNative()!==true)throw Error('Cloud stopped readiness protection lost.');
   return Object.freeze(record);
  },
  async recoverFailedChild(scope){
   if(uncertainExit||scope.signal.aborted||await assertNative()!==true)throw Error('Cloud protected exit or gate unconfirmed.');
   const reclaimed=await scope.recoverFailedCandidate(async auth=>owns(auth)&&await active.stop(active.binding)===true);
   if(!reclaimed&&active){if(await active.stop(active.binding)!==true)throw Error('Cloud child exit unconfirmed.');active=null;}
   if(active||await native.assertStopped()!==true||await scope.assertActive()!==true||await assertNative()!==true)throw Error('Cloud failed child recovery unconfirmed.');
   return true;
  }
 });
}
