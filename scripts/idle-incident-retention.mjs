// Immutable diagnostic receipts for a protected idle incident. No restart authority.
import fs from 'node:fs';
import path from 'node:path';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {assertIdleIncidentBaselineMatch} from './idle-incident-baseline.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const blocked={accountingVerified:false,startupAllowed:false,recoveryAllowed:false,operationalReady:false};
const read=(p,max=65536)=>readDesktopEvidence(p,max);
function retain(file,raw){
 let existing=false;
 try{const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 catch(e){if(e.code!=='EEXIST')throw e;existing=true;}
 const saved=read(file);
 if(!saved.raw.equals(raw))throw Error('Retained idle recovery receipt differs.');
 return {...saved,existing};
}
export async function retainProtectedIdleObservation({runtime,incidentDigest,baseline,hydration,loaderDigest,scope,assertNative,assertLoader}){
 if(!path.isAbsolute(runtime)||!hex(incidentDigest)||!hex(loaderDigest)||baseline?.incidentDigest!==incidentDigest||baseline.kind!=='idle-incident-baseline'||baseline.schema!==1||Object.keys(blocked).some(k=>baseline[k]!==false)||hydration?.baselineMatched!==true||hydration.queryCount!==18||hydration.observationVersion!==2||!hex(hydration.observationDigest)||hydration.stateReconstructed!==true||hydration.applicationHydrated!==false||hydration.automaticReplayAllowed!==false||typeof scope?.assertActive!=='function'||typeof assertNative!=='function'||typeof assertLoader!=='function')throw Error('Protected observation unavailable.');
 const marker=path.join(runtime,'.ars-writer-loss.json'),file=path.join(runtime,'idle-review-baseline-'+incidentDigest+'.json'),hydrationFile=path.join(runtime,'idle-review-hydration-'+incidentDigest+'.json');
 const check=async()=>{
  await scope.assertActive();
  if(await assertNative()!==true||read(marker,8192).digest!==incidentDigest)throw Error('Retained incident changed.');
  assertLoader();await scope.assertActive();
 };
 await check();
 // Match old baseline bytes semantically for backward-compatible diagnostics.
 let existing=false;
 const raw=Buffer.from(JSON.stringify(baseline)+'\n');
 try{const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 catch(e){if(e.code!=='EEXIST')throw e;existing=true;}
 const saved=read(file);
 assertIdleIncidentBaselineMatch(parseDesktopEvidence(saved),baseline);
 await check();
 if(read(file).digest!==saved.digest)throw Error('Retained baseline changed.');
 const hydrationRecord={schema:1,kind:'idle-recovery-hydration-rehearsal',incidentDigest,baselineDigest:saved.digest,loaderDigest,queryCount:hydration.queryCount,observationVersion:hydration.observationVersion,observationDigest:hydration.observationDigest,stateReconstructed:true,baselineMatched:true,applicationHydrated:false,automaticReplayAllowed:false,...blocked};
 const retained=retain(hydrationFile,Buffer.from(JSON.stringify(hydrationRecord)+'\n'));
 await check();
 if(read(file).digest!==saved.digest||read(hydrationFile).digest!==retained.digest)throw Error('Retained observation changed.');
 return {baselineRetained:true,baselinePreviouslyRetained:existing,baselineDigest:saved.digest,tableCount:baseline.tableCount,hydrationRehearsalMatched:true,hydrationQueryCount:hydration.queryCount,hydrationReceiptDigest:retained.digest};
}
export function assertRetainedIdleObservation({runtime,incidentDigest,retainedObservation}){
 if(!path.isAbsolute(runtime)||!hex(incidentDigest)||retainedObservation?.baselineRetained!==true||!hex(retainedObservation.baselineDigest)||!hex(retainedObservation.hydrationReceiptDigest))throw Error('Protected observation unavailable.');
 const marker=read(path.join(runtime,'.ars-writer-loss.json'),8192);
 const baseline=read(path.join(runtime,'idle-review-baseline-'+incidentDigest+'.json'));
 const hydration=read(path.join(runtime,'idle-review-hydration-'+incidentDigest+'.json'));
 if(marker.digest!==incidentDigest||baseline.digest!==retainedObservation.baselineDigest||hydration.digest!==retainedObservation.hydrationReceiptDigest)throw Error('Retained observation changed.');
 return true;
}
