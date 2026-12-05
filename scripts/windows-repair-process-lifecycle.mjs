// Bind the shared private transport to same-version repair attempts.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buildDigest} from './windows-repair-build-switch.mjs';
import {captureRepairStartupEvidence,recordRepairStartupAttempt} from './windows-repair-startup-evidence.mjs';
import {retainProtectedSpawn,assertPriorProtectedProcessesExited} from './installed-process-recovery.mjs';
import {launchProtectedProcess,ProtectedChildExitUnconfirmedError} from './installed-protected-process.mjs';
import {verifyInstalledRelease} from './verify-installed-release-readiness.mjs';
export function createWindowsRepairProcessLifecycle({loc,native,database}){
 let active=null,uncertainExit=false;
 const owns=auth=>active&&auth?.processPid===active.binding.pid&&auth.digest===active.binding.digest;
 const match=proof=>active&&proof?.pid===active.binding.pid&&proof.digest===active.binding.digest;
 return Object.freeze({
  async verifyRepairBuilds(folder,options){
   const result=await native.verifyRepairBuilds(folder,options),id=folder.slice('repair-preparation-'.length);
   await assertPriorProtectedProcessesExited({folder:join(loc.state,folder),intent:{id,previous:result.plan.previousBuildDigest,candidate:result.candidateDigest},assertProtected:native.assertMutex});
   return result;
  },
  async authenticateChild(binding){
   if(!match(binding))throw Error('No matching repair child.');
   return active.authenticate(binding);
  },
  async verifyChildStopped(auth){
   if(!owns(auth)||await active.stopped(auth)!==true)return false;
   active=null;return true;
  },
  async noProtectedChild(){return !active&&!uncertainExit;},
  async startRepairProtected(target,binding,scope){
   if(active||uncertainExit)throw Error('Previous protected repair process requires review.');
   const {project}=binding,entry=join(project,'dist','server.cjs');
   const serverDigest=createHash('sha256').update(await readFile(entry)).digest('hex');
   const assertNative=async()=>await native.assertMutex()===true&&await database.assertConfiguration()===true;
   const attempt=await recordRepairStartupAttempt(loc,{binding,target,serverDigest,scope,assertNative});
   const evidence=captureRepairStartupEvidence(loc,{id:attempt.id,role:attempt.attempt,revision:attempt.revision,project,version:attempt.version,serverDigest});
   const env=await database.environmentForRelease();
   if(env.ARS_RUNTIME_ROOT!==attempt.runtime)throw Error('Protected repair runtime differs from the verified database configuration.');
   if(attempt.runtime===project)delete env.ARS_RUNTIME_ROOT;
   const verifyRelease=async release=>evidence.assertCurrent()===true&&await assertNative()===true&&release.digest===target&&release.serverDigest===serverDigest&&await buildDigest(join(project,'dist'))===target;
   try{
    active=await launchProtectedProcess({project,version:attempt.version,digest:target,serverDigest,expected:database.expected,scope,port:3000,observeSession:database.observeSession,verifyRelease,
     environment:{...env,ARS_REPAIR_PROTECTED_STARTUP:'1',ARS_REPAIR_ID:attempt.id,ARS_REPAIR_ROLE:attempt.attempt,ARS_REPAIR_REVISION:attempt.revision},
     onSpawn:child=>retainProtectedSpawn({folder:join(loc.state,'repair-preparation-'+attempt.id),intent:attempt,role:attempt.attempt,revision:attempt.revision,pid:child.pid,scope})});
   }catch(e){if(e instanceof ProtectedChildExitUnconfirmedError)uncertainExit=true;throw e;}
   await scope.transferToChild(active.binding,auth=>active.accept(auth));
   await scope.allowChildInitialization(auth=>active.acknowledge(auth));
   const proof=await active.ready();
   const readiness=await verifyInstalledRelease(attempt.version,proof.pid,3000,{signal:scope.signal});
   if(readiness.businessTrafficAllowed!==false||readiness.operationalReady!==false)throw Error('Repair child admitted business traffic.');
   return Object.freeze({...proof,version:attempt.version,attemptRevision:attempt.revision,businessTrafficAllowed:false});
  },
  async verifyRepairReadiness(proof,binding,scope){
   if(!match(proof))return false;
   const current=await active.ready();
   if(!match(current))return false;
   const readiness=await verifyInstalledRelease(proof.version,proof.pid,3000,{signal:scope.signal});
   return readiness.businessTrafficAllowed===false&&readiness.operationalReady===false;
  },
  async stopRepairProtected(proof){return match(proof)&&await active.stop(active.binding)===true;},
  async stopFailedRepairChild(auth){return owns(auth)&&await active.stop(active.binding)===true;}
 });
}
