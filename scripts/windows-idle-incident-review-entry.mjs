// Native read-only preflight; never closes or archives an incident.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Client} from 'pg';
import dotenv from 'dotenv';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {inspectWindowsRepairRuntime} from './windows-repair-runtime-binding.mjs';
import {checkpointName,readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {reviewDrainedIdleIncident} from './windows-idle-incident-review.mjs';
import {makeIdleIncidentBaseline,assertIdleIncidentBaselineMatch} from './idle-incident-baseline.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,fingerprintRecoveryUploads} from './uninstall-table-fingerprints.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
try{
 if(process.platform!=='win32'||process.argv.length!==2)throw Error('Registered Windows review required.');
 const loc=installedStartupLocations(),project=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
 const read=(p,max)=>readDesktopEvidence(p,max),parse=p=>parseDesktopEvidence(read(p));
 const marker=read(path.join(loc.runtime,'.ars-writer-loss.json'),8192),incident={...parseDesktopEvidence(marker),digest:marker.digest};
 const native=createWindowsNativeHost({loc,toolProject:project});
 const result=await native.withMutex(async()=>{
  const db=await createInstalledDatabaseHost({loc,native,Client,parseEnv:dotenv.parse});
  if(await db.verifyDatabase()!==true)throw Error('Native database identity unavailable.');
  const snapshot=()=>{
   const current=read(path.join(loc.runtime,'.ars-writer-loss.json'),8192);
   if(current.digest!==marker.digest)throw Error('Incident changed.');
   const observation= parseDesktopEvidence(read(path.join(loc.runtime,'writer-loss-observation-'+marker.digest+'.json'),98304));
   if(typeof observation.checkpointSnapshot!=='string'||observation.checkpointSnapshot.length>87384)throw Error('Idle checkpoint missing.');
   const raw=Buffer.from(observation.checkpointSnapshot,'base64');
   if(raw.toString('base64')!==observation.checkpointSnapshot||raw.length>65536||digest(raw)!==observation.checkpointDigest)throw Error('Idle checkpoint checksum mismatch.');
   const checkpoint=JSON.parse(raw.toString('utf8'));
   const registered=inspectWindowsRepairRuntime(loc,project);
   if(registered.mode!=='permanent'||registered.runtime.toLowerCase()!==loc.runtime.toLowerCase())throw Error('Permanent installation required.');
   const binding={project,runtime:loc.runtime,version:parse(path.join(project,'package.json')).version,serverDigest:read(path.join(project,'dist','server.cjs'),256*1024*1024).digest,configurationDigest:read(path.join(loc.runtime,'.env.local')).digest,databaseBindingDigest:read(path.join(loc.control,'database-binding.json')).digest,registrationDigest:registered.registrationDigest,installationIdentityDigest:registered.installationIdentityDigest,database:db.expected};
   const drain= parse(path.join(loc.runtime,'.ars-writer-drain.json'));
   const instanceEvidence=read(path.join(loc.control,'instance.json'),8192);
   const instance=parseDesktopEvidence(instanceEvidence);
   const invalidated=read(path.join(loc.control,checkpointName(checkpoint.pipe)));
   return {incident,observation,checkpoint,binding,drain,instance,instanceDigest:instanceEvidence.digest,invalidatedCheckpoint:parseDesktopEvidence(invalidated),invalidatedCheckpointDigest:invalidated.digest};
  };
  const assertNative=async()=>await native.assertMutex()===true&&await native.assertIncidentStopped({incidentDigest:incident.digest,pid:incident.pid})===true&&await db.assertConfiguration()===true;
  const c=db.createClient();
  const hydrationModule=path.join(project,'dist','recovery-advanced-controls.mjs');
  const hydrationModuleDigest=read(hydrationModule,256*1024*1024).digest;
  const assertHydrationModule=()=>{
   if(read(hydrationModule,256*1024*1024).digest!==hydrationModuleDigest)throw Error('Recovery loader changed.');
  };
  // A partial write remains diagnostic-only; a later review must match it.
  const retainObservation=async({baseline,hydration},scope)=>{
  await scope.assertActive();
  if(await assertNative()!==true||!baseline||hydration?.baselineMatched!==true)throw Error('Protected observation unavailable.');
  assertHydrationModule();
  const file=path.join(loc.runtime,'idle-review-baseline-'+marker.digest+'.json');
  const raw=Buffer.from(JSON.stringify(baseline)+'\n');
  let existing=false;
  try{const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
  catch(e){if(e.code!=='EEXIST')throw e;existing=true;}
  const saved=read(file,65536);
  assertIdleIncidentBaselineMatch(parseDesktopEvidence(saved),baseline);
  await scope.assertActive();
  if(await assertNative()!==true||read(path.join(loc.runtime,'.ars-writer-loss.json'),8192).digest!==marker.digest||read(file,65536).digest!==saved.digest)throw Error('Retained baseline changed.');
  const hydrationRecord={schema:1,kind:'idle-recovery-hydration-rehearsal',incidentDigest:marker.digest,baselineDigest:saved.digest,loaderDigest:hydrationModuleDigest,...hydration,accountingVerified:false,startupAllowed:false,recoveryAllowed:false,operationalReady:false};
  const hydrationFile=path.join(loc.runtime,'idle-review-hydration-'+marker.digest+'.json');
  const hydrationRaw=Buffer.from(JSON.stringify(hydrationRecord)+'\n');
  try{const fd=fs.openSync(hydrationFile,'wx',0o600);try{fs.writeFileSync(fd,hydrationRaw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
  catch(e){if(e.code!=='EEXIST')throw e;}
  await scope.assertActive();
  const retained=read(hydrationFile,65536);
  if(!retained.raw.equals(hydrationRaw))throw Error('Retained hydration observation differs.');
  assertHydrationModule();
  if(await assertNative()!==true||read(path.join(loc.runtime,'.ars-writer-loss.json'),8192).digest!==marker.digest||read(file,65536).digest!==saved.digest||read(hydrationFile,65536).digest!==retained.digest)throw Error('Retained observation changed.');
  return {baselineRetained:true,baselinePreviouslyRetained:existing,baselineDigest:saved.digest,tableCount:baseline.tableCount,hydrationRehearsalMatched:true,hydrationQueryCount:hydration.queryCount,hydrationReceiptDigest:retained.digest};
  };
  const receipt=await reviewDrainedIdleIncident({snapshot,assertNative,retainObservation,verifyDatabase:binding=>verifyDesktopSessionDatabase(c,binding),
   captureBaseline:async(first,scope)=>{
    await scope.assertActive();
    const tables=await fingerprintPublicTables(c);
    await scope.assertActive();
    const catalog=await fingerprintRecoveryCatalog(c,{schema:2});
    await scope.assertActive();
    const uploads=await fingerprintRecoveryUploads(path.join(loc.runtime,'uploads'),scope);
    await scope.assertActive();
    return makeIdleIncidentBaseline({incidentDigest:first.incident.digest,evidence:first,tables,catalog,uploads});
   },
   rehearseHydration:async scope=>{
    await scope.assertActive();assertHydrationModule();
    const {rehearseReconstructedState}=await import(pathToFileURL(hydrationModule).href);
    if(typeof rehearseReconstructedState!=='function')throw Error('Recovery loader unavailable.');
    // Use the existing SELECT-only application loader; never seed, run schema
    // stages, publish in-memory state or open a business listener here.
    const observation=await rehearseReconstructedState(c,()=>scope.assertActive());
    assertHydrationModule();await scope.assertActive();
    return observation;
   },
   withProtection:work=>withMaintenanceSession(c,'hardware_pos_ars',session=>withMaintenanceTableFence(c,session,fence=>withExclusiveDesktopReview(c,fence,work)))
  });
  const {baseline,hydration,retainedObservation,...summary}=receipt;
  if(!retainedObservation||await assertNative()!==true)throw Error('Protected observation unavailable.');
  assertHydrationModule();
  if(read(path.join(loc.runtime,'.ars-writer-loss.json'),8192).digest!==marker.digest||read(path.join(loc.runtime,'idle-review-baseline-'+marker.digest+'.json'),65536).digest!==retainedObservation.baselineDigest||read(path.join(loc.runtime,'idle-review-hydration-'+marker.digest+'.json'),65536).digest!==retainedObservation.hydrationReceiptDigest)throw Error('Retained observation changed.');
  return {...summary,...retainedObservation};
 });
 console.log(JSON.stringify(result));
}catch{console.log(JSON.stringify({schema:1,state:'protected-idle-review-unavailable',startupAllowed:false,recoveryAllowed:false,operationalReady:false}));process.exitCode=1;}
