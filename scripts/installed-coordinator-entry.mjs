// Compose the installed coordinator while retaining ONE native mutex.
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {createInstalledReleaseHost} from './installed-release-host.mjs';
import {createFinalCompatibilityHost} from './installed-final-compatibility.mjs';
import {orchestrateInstalledUpdate} from './installed-update-orchestrator.mjs';
import {assertFreshCoordinatorPreflight,resolveCurrentInstalledRelease,validateCompatibilityPrerequisites} from './installed-coordinator-preflight.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createMintNativeHost} from './mint-installed-native-host.mjs';
import {realpath} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {executeActivationCommand} from './installed-activation-command.mjs';
import {inspectInstalledRecovery} from './installed-recovery-review.mjs';
import {requireRecoverableBinding,assertRecoveryPair,assertSameRecoveryReview} from './installed-recovery-entry-binding.mjs';
import {installedActivationEnabled,installedActivationBlocker} from './installed-activation-policy.mjs';
import {resolveWindowsCoordinatorRoots,resolveWindowsRegisteredOriginal} from './windows-repair-runtime-binding.mjs';
import pg from 'pg';
import dotenv from 'dotenv';
export async function runNativeCoordinator(options={}){
 return runCoordinator(options);
}
// This separate entry is diagnostic only. The ordinary install/recover
// capability policy is deliberately unchanged. The original native worker
// owns the mutex, registration and lifecycle identity; only the new JS
// coordinator's review timeout and diagnostic reporting are used.
export async function runOriginalAnchoredPreflight({candidateVersion,onProgress=()=>{}}={}){
 if(process.platform!=='win32')throw Error('Windows original-anchored preflight required.');
 return runCoordinator({candidateVersion,onProgress,reviewOnly:true},true);
}
async function runCoordinator({candidateVersion,recoveryId,confirmation,reviewOnly=true,mintFds,windowsImages,onProgress=()=>{}}={},originalAnchoredReview=false){
 const recovering=recoveryId!==undefined;
 if((recovering?(!/^[a-f0-9]{32}$/.test(recoveryId)||candidateVersion!==undefined||reviewOnly):!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(candidateVersion||''))||typeof reviewOnly!=='boolean'||typeof onProgress!=='function'||(!reviewOnly&&confirmation!==(recovering?'RECOVER VERIFIED UPDATE':'INSTALL VERIFIED UPDATE')))throw Error('Explicit managed candidate or recovery approval required.');
 if(!reviewOnly&&!installedActivationEnabled)throw Error(installedActivationBlocker);
 const loc=installedStartupLocations(),executingProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if(originalAnchoredReview&&(loc.platform!=='win32'||!reviewOnly||recovering))throw Error('Original-anchored operation is diagnostic only.');
 const initialOriginal=originalAnchoredReview?resolveWindowsRegisteredOriginal(loc):null;
 const toolProject=initialOriginal?.originalProject??executingProject;
 // The new coordinator never redirects the native worker to an arbitrary
 // candidate root. The original tree was fully checked by trusted support
 // before entry; its registration is rechecked under the existing mutex.
 const native=process.platform==='win32'?createWindowsNativeHost({loc,toolProject}):createMintNativeHost({loc,toolProject,fds:mintFds});
 return native.withMutex(async()=>{
  const progress=stage=>onProgress(Object.freeze({schema:1,stage}));
  await progress('checking-prerequisites');
  const roots=loc.platform==='win32'?resolveWindowsCoordinatorRoots(loc,toolProject):{originalProject:toolProject,toolProject};
  if(initialOriginal&&(roots.originalProject!==initialOriginal.originalProject||roots.registrationDigest!==initialOriginal.registrationDigest||roots.installationIdentityDigest!==initialOriginal.installationIdentityDigest))throw Error('Original registration changed before native preflight.');
  let recoveryReview,recoveryBinding,current;
  if(recovering){
   recoveryReview=await inspectInstalledRecovery(loc,native.assertMutex,{includeBinding:true});
   recoveryBinding=requireRecoverableBinding(recoveryReview,recoveryId);
   current=recoveryBinding.previous;candidateVersion=recoveryBinding.candidate.version;
  }else{
   await assertFreshCoordinatorPreflight(loc);
   current=await resolveCurrentInstalledRelease(loc,roots.originalProject,native.assertMutex);
  }
  if(await native.assertNativeService()!==true)throw Error('Installed service or launcher verification failed.');
  const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
  if(await database.verifyDatabase()!==true)throw Error('Installed database identity unverified.');
  await progress('checking-release-pair');
  const releaseHost=createInstalledReleaseHost({loc,native,previousProject:current.project,previousVersion:current.version,candidateVersion});
  const {previous,candidate}=await releaseHost.resolvePair();
  if(recovering)assertRecoveryPair(recoveryBinding,{previous,candidate},database.expected);
  if(loc.platform==='win32'){
   await progress(reviewOnly?'checking-compatibility-images':'preparing-compatibility-images');
   const prepared=await native.prepareCompatibilityImages(previous,candidate,!reviewOnly&&!recovering);
   validateCompatibilityPrerequisites(loc.platform,prepared);
   if(windowsImages&&(windowsImages.previous!==prepared.previous||windowsImages.candidate!==prepared.candidate))throw Error('Externally supplied dependency image does not match retained preparation.');
   windowsImages=prepared;
  }
  validateCompatibilityPrerequisites(loc.platform,windowsImages);
  // No second database connection is opened inside the table-fenced backup.
  const assertInstallation=async()=>await native.assertMutex()===true&&await database.assertConfiguration()===true;
  const verifyFinalCompatibility=createFinalCompatibilityHost({loc,toolProject,native,releaseHost,mintFds,windowsImages});
  const host=Object.freeze({...native,...database,...releaseHost,assertInstallation,verifyFinalCompatibility,
   async withMutex(work){if(await native.assertMutex()!==true)throw Error('Native mutex lost.');return work();}
  });
  if(reviewOnly){
   if(originalAnchoredReview){
    await assertFreshCoordinatorPreflight(loc);
    const latest=resolveWindowsCoordinatorRoots(loc,toolProject);
    if(latest.originalProject!==roots.originalProject||latest.registrationDigest!==roots.registrationDigest||latest.installationIdentityDigest!==roots.installationIdentityDigest||await native.assertMutex()!==true)throw Error('Original registration or native protection changed during review.');
   }
   await progress('preflight-reviewed');
   return {schema:1,kind:'installed-coordinator-preflight',previous,candidate,preflightPassed:true,activationAllowed:false,operationalReady:false};
  }
  if(recovering)assertSameRecoveryReview(recoveryReview,await inspectInstalledRecovery(loc,native.assertMutex,{includeBinding:true}));
  else{
   // Image preparation and signed-source scans can take minutes. Do not
   // rely on the earlier clean-state observation to stop the POS.
   await assertFreshCoordinatorPreflight(loc);
   const latest=await resolveCurrentInstalledRelease(loc,roots.originalProject,native.assertMutex);
   if(latest.project!==current.project||latest.version!==current.version)throw Error('Current installed release changed during preparation.');
   if(await database.verifyDatabase()!==true)throw Error('Installed database identity changed during preparation.');
  }
  if(loc.platform==='win32'){
   const latestRoots=resolveWindowsCoordinatorRoots(loc,toolProject);
   if(latestRoots.registrationDigest!==roots.registrationDigest||latestRoots.installationIdentityDigest!==roots.installationIdentityDigest||latestRoots.originalProject!==roots.originalProject)throw Error('Original installation binding changed during preparation.');
  }
  // Internal integration only. Do not connect public activation until the
  // native prerequisites and actual installed acceptance have passed.
  const old=process.env.ARS_RUNTIME_ROOT;
  if(loc.platform==='win32'&&old!==undefined&&old.toLowerCase()!==loc.runtime.toLowerCase())throw Error('Unrecognized runtime override.');
  try{
   if(loc.platform==='win32')process.env.ARS_RUNTIME_ROOT=loc.runtime;
   return await orchestrateInstalledUpdate({loc,host,previous,candidate,expected:database.expected,toolProject,confirmation:'INSTALL VERIFIED UPDATE',recoveryId,onProgress});
  }finally{if(old===undefined)delete process.env.ARS_RUNTIME_ROOT;else process.env.ARS_RUNTIME_ROOT=old;}
 });
}
// Structured native desktop protocol, never exposed to the browser server.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let lastStage='initialization';
 const emit=event=>{
  if(event.type==='progress')lastStage=event.stage;
  process.stdout.write(JSON.stringify(event)+'\n');
 };
 try{
  await executeActivationCommand(process.argv.slice(2),{run:runNativeCoordinator,emit,mintFds:process.platform==='linux'?[3,4]:undefined});
 }catch(error){
  const knownCodes=['ARS-REVIEW-TIMEOUT','ARS-REVIEW-OUTPUT-LIMIT','ARS-REVIEW-FAILED'];
  const code=knownCodes.includes(error?.code)?error.code:'ARS-UPDATE-BLOCKED';
  emit({schema:1,type:'error',stage:lastStage,code,message:'Update operation blocked or failed. Review retained evidence before restarting.'});
  process.exitCode=1;
 }
}
