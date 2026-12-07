// Native read-only preflight; never closes or archives an incident.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {withIdleReplacementWriter} from './idle-replacement-writer.mjs';
import {compareIdleReplacement} from './idle-replacement-comparison.mjs';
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
import {makeIdleIncidentBaseline} from './idle-incident-baseline.mjs';
import {retainProtectedIdleObservation,assertRetainedIdleObservation} from './idle-incident-retention.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,fingerprintRecoveryUploads} from './uninstall-table-fingerprints.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
export async function runWindowsIdleIncidentReview({verifyReplacement=false}={}){
 if(process.platform!=='win32')throw Error('Registered Windows review required.');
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
  const retainObservation=({baseline,hydration},scope)=>retainProtectedIdleObservation({runtime:loc.runtime,incidentDigest:marker.digest,baseline,hydration,loaderDigest:hydrationModuleDigest,scope,assertNative,assertLoader:assertHydrationModule});
  const captureBaseline=async(client,first,scope)=>{
    await scope.assertActive();
    const tables=await fingerprintPublicTables(client);
    await scope.assertActive();
    const catalog=await fingerprintRecoveryCatalog(client,{schema:2});
    await scope.assertActive();
    const uploads=await fingerprintRecoveryUploads(path.join(loc.runtime,'uploads'),scope);
    await scope.assertActive();
    return makeIdleIncidentBaseline({incidentDigest:first.incident.digest,evidence:first,tables,catalog,uploads});
  };
  const receipt=await reviewDrainedIdleIncident({snapshot,assertNative,retainObservation,verifyDatabase:binding=>verifyDesktopSessionDatabase(c,binding),
   captureBaseline:(first,scope)=>captureBaseline(c,first,scope),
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
  assertRetainedIdleObservation({runtime:loc.runtime,incidentDigest:marker.digest,retainedObservation});
  if(!verifyReplacement)return {...summary,...retainedObservation};
  // Exercise a NEW dedicated session without releasing the native mutex.
  // The original review has closed its database client. Both the durable
  // review and the freshly reconstructed database must still match.
  const first=snapshot();
  const preparation={state:'idle-preparation-verified',incidentDigest:marker.digest,baselineDigest:retainedObservation.baselineDigest,hydrationReceiptDigest:retainedObservation.hydrationReceiptDigest,startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false,automaticReplayAllowed:false};
  const verifyLocal=async()=>{
   if(await assertNative()!==true||!isDeepStrictEqual(first,snapshot()))throw Error('Replacement incident context changed.');
   assertHydrationModule();
   return assertRetainedIdleObservation({runtime:loc.runtime,incidentDigest:marker.digest,retainedObservation});
  };
  const candidate=db.createClient();
  const {reconstructProtectedState}=await import(pathToFileURL(hydrationModule).href);
  if(typeof reconstructProtectedState!=='function')throw Error('Replacement state loader unavailable.');
  let retained,handoffRetained;
  const replacement=await withIdleReplacementWriter({
   client:candidate,previousClient:c,expected:db.expected,preparation,assertLocal:verifyLocal,
   reconstruct:(client,verify,_incident,signal)=>compareIdleReplacement({
    baseline,hydration,capture:()=>captureBaseline(client,first,{assertActive:verify,signal}),
    reconstruct:()=>reconstructProtectedState(client,verify),assertActive:verify
   }),
   observe:async scope=>{
    await scope.assertActive();
    const record={schema:1,kind:'idle-replacement-observation',incidentDigest:marker.digest,baselineDigest:preparation.baselineDigest,hydrationReceiptDigest:preparation.hydrationReceiptDigest,observationDigest:scope.observation.observationDigest,backendPid:scope.owner.pid,backendStarted:scope.owner.started,recordedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false,automaticReplayAllowed:false};
    const file=path.join(loc.runtime,'idle-replacement-'+marker.digest+'-'+randomUUID()+'.json'),raw=Buffer.from(JSON.stringify(record)+'\n');
    const fd=fs.openSync(file,'wx',0o600);
    try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    const saved=read(file);
    if(!saved.raw.equals(raw))throw Error('Replacement receipt unavailable.');
    await scope.assertActive();
    if(read(file).digest!==saved.digest)throw Error('Replacement receipt changed.');
    retained={file,digest:saved.digest};
    return true;
   },
   observeHandoff:async proof=>{
    if(!retained||read(retained.file).digest!==retained.digest||await verifyLocal()!==true)throw Error('Replacement observation changed before handoff.');
    const record={...proof,kind:'idle-writer-handoff-observation',incidentDigest:marker.digest,replacementReceiptDigest:retained.digest,baselineDigest:preparation.baselineDigest,hydrationReceiptDigest:preparation.hydrationReceiptDigest,recordedAt:new Date().toISOString()};
    const file=path.join(loc.runtime,'idle-handoff-'+marker.digest+'-'+randomUUID()+'.json'),raw=Buffer.from(JSON.stringify(record)+'\n');
    const fd=fs.openSync(file,'wx',0o600);
    try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    const saved=read(file);
    if(!saved.raw.equals(raw)||await verifyLocal()!==true)throw Error('Handoff receipt unavailable.');
    handoffRetained={file,digest:saved.digest};
    return true;
   }
  });
  await verifyLocal();
  if(!retained||read(retained.file).digest!==retained.digest||replacement.observationDigest!==hydration.observationDigest)throw Error('Replacement receipt not verified.');
  if(replacement.handoffRehearsed!==true||replacement.writerRetainedDuringHandoff!==true||!handoffRetained||read(handoffRetained.file).digest!==handoffRetained.digest)throw Error('Candidate handoff rehearsal not verified.');
  return {...summary,...retainedObservation,replacementWriterVerified:true,replacementReceiptDigest:retained.digest,handoffRehearsed:true,handoffReceiptDigest:handoffRetained.digest};
 });
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==2)throw Error('Unexpected arguments.');
  console.log(JSON.stringify(await runWindowsIdleIncidentReview()));
 }catch{console.log(JSON.stringify({schema:1,state:'protected-idle-review-unavailable',startupAllowed:false,recoveryAllowed:false,operationalReady:false}));process.exitCode=1;}
}
