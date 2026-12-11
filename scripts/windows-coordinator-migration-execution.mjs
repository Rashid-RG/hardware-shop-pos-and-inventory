// Internal execution composition. Public entry remains acceptance-locked.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {createInstalledReleaseHost} from './installed-release-host.mjs';
import {composeInstalledCoordinatorHost} from './installed-coordinator-host-composition.mjs';
import {orchestrateInstalledUpdate} from './installed-update-orchestrator.mjs';
import {assertFreshCoordinatorPreflight,resolveCurrentInstalledRelease} from './installed-coordinator-preflight.mjs';
import {inspectInstalledRecovery} from './installed-recovery-review.mjs';
import {planProtectedMigration} from './windows-coordinator-migration-execution-plan.mjs';
import {reviewRegisteredMigrationOffer,reviewRegisteredSupport,reviewScopedMigrationOffer} from './windows-coordinator-support-review.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {assertMigrationExecutionAccepted,assertScopedMigrationAcceptance,validateMigrationExecutionConfirmation} from './windows-coordinator-migration-execution-policy.mjs';
import pg from 'pg';
import dotenv from 'dotenv';
export async function executeProtectedMigration({version,supportDirectory,confirmation,recoveryId,acceptanceOnly=false,onProgress=()=>{}}={}){
 if(acceptanceOnly!==true)assertMigrationExecutionAccepted();
 validateMigrationExecutionConfirmation(confirmation,recoveryId);
 if(process.platform!=='win32'||typeof onProgress!=='function'||!isAbsolute(supportDirectory||'')||!/^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$/.test(version||''))throw Error('Exact Windows migration scope required.');
 const loc=installedStartupLocations(),reg=join(loc.state,'runtime-registration.json');
 const st=await lstat(reg);
 if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>65536||(await realpath(reg)).toLowerCase()!==reg.toLowerCase())throw Error('Original registration unavailable.');
 const toolProject=JSON.parse(await readFile(reg,'utf8')).project;
 if(!isAbsolute(toolProject||'')||inspectWindowsPermanentRegistration(loc,toolProject).mode!=='permanent')throw Error('Registered original unavailable.');
 if(acceptanceOnly===true)assertScopedMigrationAcceptance({loc,toolProject,version});
 const recovering=recoveryId!==undefined;
 const native=createWindowsNativeHost({loc,toolProject,migrationReview:{version,supportDirectory,recoveryId},migrationExecution:confirmation,acceptanceOnly,onProgress:stage=>onProgress(Object.freeze({schema:1,stage}))});
 return native.withMutex(async()=>{
  if(acceptanceOnly===true)assertScopedMigrationAcceptance({loc,toolProject,version});
  const report=stage=>onProgress(Object.freeze({schema:1,stage}));
  await report('checking-migration-prerequisites');
  const review=await native.authenticatedMigrationObservation();
  const recoveryReview=recovering?await inspectInstalledRecovery(loc,native.assertMutex,{includeBinding:true}):undefined;
  if(!recovering)await assertFreshCoordinatorPreflight(loc);
  if(await native.assertNativeService()!==true)throw Error('Registered native service unverified.');
  const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
  if(await database.verifyDatabase()!==true)throw Error('Registered database identity unverified.');
  const current=recovering?recoveryReview?.binding?.previous:await resolveCurrentInstalledRelease(loc,toolProject,native.assertMutex);
  if(!current||current.project.toLowerCase()!==toolProject.toLowerCase()||current.version!=='1.0.12')throw Error('Original migration release differs.');
  const releaseHost=createInstalledReleaseHost({loc,native,previousProject:current.project,previousVersion:current.version,candidateVersion:version});
  const {previous,candidate}=await releaseHost.resolvePair();
  await report('checking-retained-compatibility-images');
  const windowsImages=await native.prepareCompatibilityImages(previous,candidate,false);
  // Recheck the support bundle and, for a fresh transaction only, the offer.
  const support=await reviewRegisteredSupport(supportDirectory);
  if(support.sourceCommit!==review.sourceCommit||support.payloadDigest!==review.payloadDigest||support.manifestDigest!==review.supportManifestDigest)throw Error('Migration support changed.');
  if(!recovering){
   const offer=acceptanceOnly===true?await reviewScopedMigrationOffer(version):await reviewRegisteredMigrationOffer();
   if(offer.version!==version||offer.sourceCommit!==review.sourceCommit||offer.archiveDigest!==review.candidateArchiveDigest)throw Error('Current migration offer changed.');
   await assertFreshCoordinatorPreflight(loc);
   const latest=await resolveCurrentInstalledRelease(loc,toolProject,native.assertMutex);
   if(latest.project!==current.project||latest.version!==current.version)throw Error('Original release changed.');
  }
  if(await database.verifyDatabase()!==true||await native.assertMutex()!==true)throw Error('Migration database or mutex changed.');
  const latestRecoveryReview=recovering?await inspectInstalledRecovery(loc,native.assertMutex,{includeBinding:true}):undefined;
  const plan=planProtectedMigration({loc,toolProject,previous,candidate,review,windowsImages,expected:database.expected,confirmation,recoveryId,recoveryReview,latestRecoveryReview,acceptanceOnly});
  if(acceptanceOnly===true)assertScopedMigrationAcceptance({loc,toolProject,version});
  const host=composeInstalledCoordinatorHost({loc,toolProject,native,database,releaseHost,windowsImages:plan.windowsImages,correctedToolkit:plan.correctedToolkit});
  const old=process.env.ARS_RUNTIME_ROOT;
  if(old!==undefined&&old.toLowerCase()!==loc.runtime.toLowerCase())throw Error('Unexpected runtime override.');
  try{
   process.env.ARS_RUNTIME_ROOT=loc.runtime;
   return await orchestrateInstalledUpdate({loc,host,previous:plan.previous,candidate:plan.candidate,expected:plan.expected,toolProject,confirmation:'INSTALL VERIFIED UPDATE',migrationBinding:plan.migrationBinding,recoveryId:plan.recoveryId,onProgress});
  }finally{if(old===undefined)delete process.env.ARS_RUNTIME_ROOT;else process.env.ARS_RUNTIME_ROOT=old;}
 });
}
// Fixed command line only; never used by the browser or ordinary update UI.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const a=process.argv.slice(2);
  if(a.length!==4&&a.length!==5)throw Error('Exact migration command required.');
  const [mode,version,supportDirectory,confirmation,recoveryId]=a;
  const acceptanceOnly=mode===(recoveryId?'--acceptance-recover':'--acceptance-install');
  if(!acceptanceOnly&&mode!==(recoveryId?'--recover':'--install'))throw Error('Exact migration mode required.');
  console.log(JSON.stringify(await executeProtectedMigration({version,supportDirectory,confirmation,recoveryId,acceptanceOnly,onProgress:r=>console.log(JSON.stringify(r))})));
 }catch(error){console.error('Migration execution blocked: '+error.message);process.exitCode=1;}
}
