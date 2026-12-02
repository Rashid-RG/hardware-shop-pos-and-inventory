// Native protected incident preflight. Never grants normal POS startup.
import pg from 'pg';
import dotenv from 'dotenv';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {withInstalledUpdateProtection} from './installed-update-protection.mjs';
import {launchProtectedProcess} from './installed-protected-process.mjs';
import {processDefinitelyAbsent} from './installed-process-recovery.mjs';
import {capturePendingWriterRestart} from './writer-loss-closure.mjs';
import {matchingReleaseReview} from './writer-loss-closure-binding.mjs';
import {retainWriterRecoveryStartupAttempt,retainRecoveryStartupSpawn,retainRecoveryStartupPreflight,assertUnusedRecoveryStartup} from './writer-loss-protected-startup.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false};
export async function runWriterRecoveryStartupPreflight({loc,native,authorization}={}){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 if(authorization?.state!=='restart-authorized'||await native.assertMutex()!==true||await native.assertNativeService()!==true||await native.assertRecoveryStopped(authorization)!==true)throw Error('Native stopped recovery context required.');
 const pending=capturePendingWriterRestart(loc.runtime,authorization.incidentDigest,authorization.authorizationDigest),r=pending.record;
 if(r.previousPid!==authorization.previousPid||r.project!==authorization.release?.project||r.version!==authorization.release.version||r.serverDigest!==authorization.release.serverDigest||r.binding.releaseDigest!==authorization.release.digest)throw Error('Restart release mismatch.');
 assertUnusedRecoveryStartup(loc,authorization.incidentDigest,authorization.authorizationDigest);
 const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
 if(Object.keys(database.expected).some(k=>database.expected[k]!==r.binding.database[k])||await database.verifyDatabase()!==true)throw Error('Native database mismatch.');
 const release=await native.reviewNativeRelease(r.project,r.version,'previous');
 if(!matchingReleaseReview(release,release,r.project,r.version)||release.digest!==r.binding.releaseDigest||release.serverDigest!==r.serverDigest)throw Error('Verified release unavailable.');
 const hold=async()=>pending.assertCurrent()===true&&await native.assertMutex()===true&&await database.assertConfiguration()===true;
 const verifyRelease=async()=>await hold()===true&&matchingReleaseReview(release,await native.reviewNativeRelease(r.project,r.version,'previous'),r.project,r.version);
 const environment=await database.environmentForRelease();
 let child,authenticated,stopped=false;
 return withInstalledUpdateProtection(database.createClient(),database.expected,{
  assertMaintenanceHold:hold,
  authenticateChild:async binding=>{
   authenticated=await child.authenticate(binding);return authenticated;
  },
  verifyChildStopped:async auth=>stopped&&await child.stopped(auth)&&processDefinitelyAbsent(auth.processPid),
  work:async scope=>{
   const attempt=await retainWriterRecoveryStartupAttempt(loc,{incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,scope,assertNative:()=>native.assertMutex(),verifyRelease});
   try{
    child=await launchProtectedProcess({project:r.project,version:r.version,digest:r.binding.releaseDigest,serverDigest:r.serverDigest,expected:database.expected,scope,observeSession:database.observeSession,verifyRelease,onSpawn:binding=>retainRecoveryStartupSpawn(loc,attempt,binding.pid,scope),environment:{...environment,ARS_INCIDENT_PROTECTED_STARTUP:'1',ARS_INCIDENT_DIGEST:authorization.incidentDigest,ARS_INCIDENT_AUTHORIZATION_DIGEST:authorization.authorizationDigest,ARS_INCIDENT_ATTEMPT_DIGEST:attempt.attemptDigest},incidentPreflight:true});
    await scope.transferToChild(child.binding,()=>child.accept({...authenticated,pid:authenticated.backendPid,processPid:authenticated.pid}));
    await scope.allowChildInitialization(()=>child.acknowledge({...authenticated,pid:authenticated.backendPid,processPid:authenticated.pid}));
    const proof=await child.incidentReady();
    await scope.assertActive();
    stopped=await child.stop(child.binding);
    if(!stopped||!processDefinitelyAbsent(child.binding.pid))throw Error('Protected child exit unconfirmed.');
    await scope.reclaimAfterStop();
    await scope.assertActive();
    if(await verifyRelease()!==true||await native.assertRecoveryStopped(authorization)!==true)throw Error('Stopped release changed.');
    const receipt=await retainRecoveryStartupPreflight(loc,attempt,{...proof,processExited:true,writerReclaimed:true},scope);
    return {...receipt,state:'protected-startup-preflight-verified',...blocked};
   }finally{
    if(child&&!stopped){await child.stop(child.binding); }
   }
  }
 });
}
