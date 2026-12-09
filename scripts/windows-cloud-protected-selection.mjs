// Internal native Windows recovery selection coordinator.
// No UI/CLI entry point. Selection alone retains the recovery hold.
// Explicit operational confirmation permits independently verified closure.
import pg from 'pg';
import dotenv from 'dotenv';
import {execFile} from 'node:child_process';
import {promisify,isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {join,resolve,isAbsolute} from 'node:path';
import {lstat,readdir} from 'node:fs/promises';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledDatabaseHost,installedDatabaseConnection,validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {reviewCurrentWindowsMaintenanceInstallation} from './windows-maintenance-current-identity.mjs';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {windowsCloudCandidateNames,validateWindowsCandidateContainer} from './windows-cloud-candidate-stage.mjs';
import {prepareWindowsCloudRecoveryHold,readWindowsCloudRecoveryEvidence,readArchivedWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
import {withInstalledCloudClusterFence} from './cloud-recovery-cluster-fence.mjs';
import {executeInstalledCloudCutover} from './cloud-recovery-cutover-rehearsal.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withInstalledUpdateProtection} from './installed-update-protection.mjs';
import {createWindowsCloudProcessLifecycle} from './windows-cloud-process-lifecycle.mjs';
import {buildDigest} from './windows-repair-build-switch.mjs';
import {inspectCompletedCloudReadiness} from './windows-cloud-startup-evidence.mjs';
import {prepareCloudOperationalRestart,retainCloudRestartAuthorization} from './windows-cloud-restart-preparation.mjs';
import {finalizeWindowsCloudOperationalRestart} from './windows-cloud-operational-closure.mjs';
import {inspectOperationalRelease} from './installed-operational-restart.mjs';
import {inspectCloudCutoverJournal} from './cloud-recovery-cutover-rehearsal.mjs';
import {selectRetainedCloudReadinessAttempt} from './cloud-recovery-readiness-resume.mjs';
import {assertPriorCloudProcessesExited} from './windows-cloud-process-lifecycle.mjs';
import {open} from 'node:fs/promises';
const run=promisify(execFile);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
export async function runWindowsCloudProtectedSelection({root,recoveryId,signal,confirmation,verifyReadiness=false,operationalConfirmation,authorizationDigest}={}){
 if(typeof verifyReadiness!=='boolean'||process.platform!=='win32'||!isAbsolute(root||'')||!same(resolve(root),root)||!isAbsolute(process.env.LOCALAPPDATA||'')||!signal||signal.aborted||!['SELECT VERIFIED CLOUD CANDIDATE','ROLL BACK VERIFIED CLOUD CANDIDATE'].includes(confirmation)||['ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>process.env[k]!==undefined))throw Error('Explicit native Windows recovery selection required.');
 const reopen=operationalConfirmation==='REOPEN VERIFIED CLOUD RECOVERY';
 if((operationalConfirmation!==undefined&&!reopen)||(reopen&&!verifyReadiness)||(authorizationDigest!==undefined&&(!reopen||typeof authorizationDigest!=='string'||!/^[a-f0-9]{64}$/.test(authorizationDigest))))throw Error('Explicit verified cloud operational restart required.');
 const names=windowsCloudCandidateNames(recoveryId),state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),control=join(state,'desktop-control'),runtime=join(state,'runtime'),folder=join(state,'cloud-recovery-rollback',recoveryId);
 const rollback=confirmation==='ROLL BACK VERIFIED CLOUD CANDIDATE';
 const native=createWindowsNativeHost({loc:{platform:'win32',state,control,runtime},toolProject:root});
 return native.withMutex(async()=>{
  const assertNativeMutex=async()=>{signal.throwIfAborted();if(await native.assertMutex()!==true)throw Error('Native Windows mutex unavailable.');signal.throwIfAborted();return true;};
  const assertNativeStopped=async()=>{signal.throwIfAborted();if(await native.assertMutex()!==true||await native.assertStopped()!==true||await native.assertMutex()!==true)throw Error('Native Windows shutdown protection unavailable.');signal.throwIfAborted();return true;};
  await assertNativeStopped();
  const installation=await reviewCurrentWindowsMaintenanceInstallation(root);
  if(!same(installation.installation,root))throw Error('Native recovery installation differs.');
  const holdPath=join(control,'cloud-recovery-pending.json');
  if(!await exists(holdPath)&&authorizationDigest===undefined){
   if(rollback)throw Error('No retained recovery hold for rollback.');
   await prepareWindowsCloudRecoveryHold({state,recoveryId,signal,assertProtected:assertNativeStopped,confirmation:'PREPARE VERIFIED CLOUD ACTIVATION HOLD'});
  }
  const initial=authorizationDigest===undefined?readWindowsCloudRecoveryEvidence(state,recoveryId):readArchivedWindowsCloudRecoveryEvidence(state,recoveryId),h=initial.handoff;
  const binding=validateInstalledDatabaseBinding('win32',parse(initial.pair.previous.binding));
  const connection=installedDatabaseConnection('win32',dotenv.parse(readBoundFile(join(runtime,'.env.local'),65536)));
  if(!same(parse(initial.pair.previous.registration).project,root)||!same(parse(initial.pair.previous.registration).runtime,runtime)||!['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'].includes(binding.endpoint)||binding.systemIdentifier!==h.systemIdentifier)throw Error('Registered native recovery binding differs.');
  const invoke=async args=>{
   signal.throwIfAborted();
   const r=await run('docker.exe',args,{windowsHide:true,shell:false,timeout:15000,maxBuffer:4*1024*1024,signal});
   signal.throwIfAborted();return r.stdout.trim();
  };
  const docker=args=>invoke(['--host',binding.endpoint,...args]);
  const observeNative=async()=>{
   await assertNativeMutex();
   if(await invoke(['context','show'])!==binding.context||await invoke(['context','inspect',binding.context,'--format','{{.Endpoints.docker.Host}}'])!==binding.endpoint)throw Error('Registered Docker context changed.');
   const containers=JSON.parse(await docker(['container','inspect','ars-windows-pilot-postgres']));
   if(!Array.isArray(containers)||containers.length!==1)throw Error('Unique registered Docker container required.');
   const container=validateWindowsCandidateContainer(containers[0],binding);
   // Observe from the maintenance database, not the closed business
   // database. No connection admission or SQL mutations are performed.
   const sql="SELECT system_identifier::text FROM pg_control_system()";
   if(await docker(['exec',container.containerId,'psql','-XwAt','-U','ars','-d','postgres','-v','ON_ERROR_STOP=1','-c',sql])!==h.systemIdentifier)throw Error('Registered native cluster differs.');
   await assertNativeMutex();return container;
  };
  const container=await observeNative();
  if(container.containerId!==initial.candidate.native?.containerId)throw Error('Staged recovery container differs.');
  const assertNativeDatabase=async()=>{if(!isDeepStrictEqual(await observeNative(),container))throw Error('Native cluster restarted during recovery.');return true;};
  const project=initial.handoff.release?.project??root;
  let release,verifyRelease;
  if(verifyReadiness){
   const version=parse(readBoundFile(join(project,'package.json'),65536)).version;
   const reviewed=await native.reviewNativeRelease(project,version,'previous');
   const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
   const serverDigest=createHash('sha256').update(await (await import('node:fs/promises')).readFile(join(project,'dist','server.cjs'))).digest('hex');
   const distDigest=await buildDigest(join(project,'dist'));
   if(reviewed.schema!==1||reviewed.activationAllowed!==false||!same(reviewed.project,project)||reviewed.version!==version||!hex(reviewed.digest)||!hex(distDigest)||reviewed.serverDigest!==serverDigest||!['retained-initial-installation','signed-source-and-local-build'].includes(reviewed.provenance))throw Error('Installed application release review differs.');
   if(initial.handoff.release&&(initial.handoff.release.version!==version||initial.handoff.release.serverDigest!==serverDigest))throw Error('Prepared cloud release identity changed.');
   release=Object.freeze({project,version,digest:distDigest,serverDigest});
   verifyRelease=async supplied=>await assertNativeMutex()===true&&same(supplied.project,project)&&supplied.version===version&&supplied.digest===distDigest&&supplied.serverDigest===serverDigest&&await buildDigest(join(project,'dist'))===distDigest;
  }
  const admin=new pg.Client({...connection,database:'postgres',query_timeout:15000});
  try{
   await admin.connect();
   const finish=async approved=>{
    const loc={platform:'win32',state,control,runtime};
    if(await exists(holdPath)){
     await finalizeWindowsCloudOperationalRestart(admin,{loc,project,recoveryId,authorizationDigest:approved,confirmation:operationalConfirmation,signal,assertNativeStopped,assertNativeDatabase,verifyRelease});
    }else{
     const receipt=parse(readBoundFile(join(control,'cloud-operational-restart.json'),65536));
     if(receipt.recoveryId!==recoveryId||receipt.authorizationDigest!==approved)throw Error('Completed cloud closure differs.');
    }
    const authorized=await inspectOperationalRelease(loc,assertNativeMutex);
    if(authorized?.cloudRecoveryId!==recoveryId||authorized.release.serverDigest!==release.serverDigest||authorized.release.version!==release.version||!same(authorized.release.project,project))throw Error('Cloud operational release differs.');
    // The normal launcher independently resolves the authorized release and
    // verifies actual database identity under its own startup gate.
    await assertNativeMutex();
    const selected=parse(readBoundFile(join(control,'cloud-operational-restart.json'),65536));
    if(selected.authorizationDigest!==approved||selected.recoveryId!==recoveryId||!['candidate','previous'].includes(selected.selection))throw Error('Cloud restart selection differs.');
    const ready=await native.restartCloudAndVerify(authorized.release,approved);
    return Object.freeze({status:'operational',recoveryId,selection:selected.selection,database:authorized.database,protectedReadinessVerified:true,operationalReady:true,processId:ready.pid});
   };
   if(authorizationDigest!==undefined)return await finish(authorizationDigest);
   const transferExists=await exists(join(folder,'cloud-cluster-handoff.json'));
   if(rollback&&!transferExists)throw Error('No completed original maintenance transfer for rollback.');
   const handoffOriginal=transferExists?undefined:async disable=>{
    const original=new pg.Client(connection);
    return withMaintenanceSession(original,names.active,session=>withMaintenanceTableFence(original,session,async fence=>{
     const scope=Object.freeze({owner:fence.owner,signal:AbortSignal.any([signal,fence.signal]),assertActive:async()=>{signal.throwIfAborted();await assertNativeStopped();await fence.assertActive();signal.throwIfAborted();}});
     await disable(original,scope);
    }));
   };
   const result=await withInstalledCloudClusterFence(admin,{state,recoveryId,signal,assertNativeStopped,assertNativeDatabase,handoffOriginal,assertNativeMutex:verifyReadiness?assertNativeMutex:undefined,work:async scope=>{
    let selection=await executeInstalledCloudCutover(admin,{state,scope,rollbackVerifiedCandidate:rollback});
    if(!verifyReadiness)return selection;
    const verifySelected=async direction=>scope.withReadinessAdmission({direction,verifyStopped:assertNativeStopped,work:async admission=>{
     const loc={platform:'win32',state,control,runtime};
     const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
     if(database.expected.database!==admission.database||database.expected.databaseOid!==admission.databaseOid||database.expected.systemIdentifier!==admission.systemIdentifier)throw Error('Selected readiness database differs.');
     const assertCluster=async()=>await admission.assertActive()===true&&await assertNativeDatabase()===true;
     const lifecycle=createWindowsCloudProcessLifecycle({loc,native,database,recoveryId,release,assertCluster,verifyRelease});
     let proof,readinessFailed=false;
     await withInstalledUpdateProtection(database.createClient(),database.expected,{
      assertMaintenanceHold:async()=>await assertCluster()===true&&await database.assertConfiguration()===true,
      authenticateChild:lifecycle.authenticateChild,verifyChildStopped:lifecycle.verifyChildStopped,
      work:async writer=>{
       try{proof=await lifecycle.start(writer);}
       catch(error){await lifecycle.recoverFailedChild(writer);readinessFailed=true;return;}
       // A failed completion publication is not a failed readiness attempt.
       // Retain the hold rather than guess whether readiness completed.
       proof=await lifecycle.stopAndReclaim(writer,proof);
      }
     });
     if(await lifecycle.noProtectedChild()!==true||await assertNativeStopped()!==true||await assertCluster()!==true)throw Error('Protected application shutdown unconfirmed.');
     return Object.freeze({readinessFailed,proof});
    }});
    const complete=async(proof)=>{
     const assertProtected=async()=>await scope.assertActive()===true&&await assertNativeStopped()===true;
     await assertPriorCloudProcessesExited({folder,recoveryId,assertProtected});
     const loc={platform:'win32',state,control,runtime};
     const observation=await inspectCompletedCloudReadiness(loc,{recoveryId,project,revision:proof.revision,signal:scope.signal,assertProtected});
     if(observation.selection!==selection.selection||observation.releaseDigest!==release.digest||observation.serverDigest!==release.serverDigest||observation.holdDigest!==scope.holdDigest)throw Error('Completed cloud readiness selection differs.');
     const receipt=Buffer.from(JSON.stringify(observation)+'\n');
     const receiptPath=join(folder,'cloud-completed-readiness-'+observation.terminalDigest+'.json');
     if(!await exists(receiptPath)){
      const file=await open(receiptPath,'wx',0o600);
      try{await file.writeFile(receipt);await file.sync();}finally{await file.close();}
     }
     if(!readBoundFile(receiptPath,65536).equals(receipt)||await assertProtected()!==true||!isDeepStrictEqual(await inspectCompletedCloudReadiness(loc,{recoveryId,project,revision:proof.revision,signal:scope.signal,assertProtected}),observation))throw Error('Completed cloud readiness publication unconfirmed.');
     const completion=Object.freeze({...observation,completionDigest:createHash('sha256').update(receipt).digest('hex')});
     const restartPreparation=await prepareCloudOperationalRestart(admin,{loc,project,recoveryId,scope,completion,assertStopped:assertNativeStopped});
     const restartAuthorization=await retainCloudRestartAuthorization(admin,{loc,project,recoveryId,scope,preparation:restartPreparation,assertStopped:assertNativeStopped});
     return Object.freeze({...completion,restartPreparation,restartAuthorization});
    };
    // A completed receipt is reusable only after full protected reinspection.
    // Never launch a second child for an already verified terminal selection.
    const terminal=await inspectCloudCutoverJournal(folder,scope.holdDigest);
    const completedPath=join(folder,'cloud-completed-readiness-'+terminal.previous+'.json');
    if(await exists(completedPath)){
     const saved=parse(readBoundFile(completedPath,65536));
     const readiness=await complete({revision:saved.revision});
     return Object.freeze({...selection,protectedReadinessVerified:true,readiness,completionReverified:true});
    }
    // A crash may leave a fully stopped readiness attempt and closed
    // admission without the derived completion receipt. Reverify that
    // original evidence under the same fence, never open another admission.
    const assertResumeProtected=async()=>await scope.assertActive()===true&&await assertNativeStopped()===true;
    if(!await assertResumeProtected())throw Error('Readiness resume protection lost.');
    const attemptNames=async()=>(await readdir(folder)).filter(n=>/^cloud-startup-attempt-/i.test(n)).sort();
    const retainedNames=await attemptNames();
    if(retainedNames.length>64)throw Error('Readiness inventory requires review.');
    const retained=retainedNames.map(name=>({name,raw:readBoundFile(join(folder,name),65536)}));
    const revision=selectRetainedCloudReadinessAttempt(retained.map(({name,raw})=>({name,record:parse(raw)})),{recoveryId,terminalDigest:terminal.previous});
    if(!await assertResumeProtected()||!isDeepStrictEqual(await attemptNames(),retainedNames)||retained.some(({name,raw})=>!readBoundFile(join(folder,name),65536).equals(raw))||!isDeepStrictEqual(await inspectCloudCutoverJournal(folder,scope.holdDigest),terminal))throw Error('Readiness resume evidence changed.');
    if(revision){
     // Missing or mismatched stop/closure evidence is a blocked incident,
     // not permission to retry a protected child or guess at rollback.
     const readiness=await complete({revision});
     return Object.freeze({...selection,protectedReadinessVerified:true,readiness,completionReverified:true});
    }
    const tested=await verifySelected(selection.selection);
    if(tested.value.readinessFailed){
     if(selection.selection!=='candidate')throw Error('Original protected readiness failed; retained hold requires review.');
     selection=await executeInstalledCloudCutover(admin,{state,scope,rollbackVerifiedCandidate:true});
     const restored=await verifySelected('previous');
     if(restored.value.readinessFailed)throw Error('Rollback protected readiness failed; retained hold requires review.');
     return Object.freeze({...selection,protectedReadinessVerified:true,readiness:await complete(restored.value.proof),rolledBackAfterReadinessFailure:true});
    }
    return Object.freeze({...selection,protectedReadinessVerified:true,readiness:await complete(tested.value.proof),rolledBackAfterReadinessFailure:false});
   }});
   await assertNativeStopped();
   if(result.selectionVerified!==true||result.connectionsDisabled!==true||result.startupAllowed!==false||result.operationalRecoveryAuthorized!==false||result.operationalReady!==false)throw Error('Protected selection result differs.');
   if(reopen){
    if(result.protectedReadinessVerified!==true||!result.readiness?.restartAuthorization?.authorizationDigest)throw Error('Cloud restart authorization unavailable.');
    return await finish(result.readiness.restartAuthorization.authorizationDigest);
   }
   return result;
  }finally{await admin.end().catch(()=>{});}
 });
}
