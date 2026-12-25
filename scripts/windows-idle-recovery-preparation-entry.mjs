// Fixed local Windows entry. No operator accounting answers, live restore,
// startup authorization, arbitrary commands or business transaction replay.
import path from 'node:path';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {readWriterLossObservation,idleExceptionReported} from './writer-loss-activity-observation.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {verifyRetainedIncidentDrain} from './verify-windows-incident-drain.mjs';
import {runWindowsIdleIncidentReview} from './windows-idle-incident-review-entry.mjs';
import {prepareIdleRecovery} from './idle-recovery-preparation.mjs';
try{
 if(process.platform!=='win32'||process.argv.length!==2)throw Error('Registered Windows recovery required.');
 const loc=installedStartupLocations(),project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const inspect=()=>inspectWriterLoss(loc.runtime);
 const result=await prepareIdleRecovery({inspect,observe:()=>readWriterLossObservation(loc.runtime),
  verifyDrain:()=>verifyRetainedIncidentDrain({readIncident:inspect,native:createWindowsNativeHost({loc,toolProject:project})}),
  review:()=>runWindowsIdleIncidentReview({verifyReplacement:true}),requireReplacement:true});
 // Keep the protected verdict. Only add guidance after a verified stop.
 if(result.state==='idle-preparation-blocked'&&result.stage==='idle-evidence'){
  const current=await inspect();
  if(current.state==='reconciliation-required'&&idleExceptionReported(loc.runtime,current.incidentDigest)){
   result.idleExceptionReported=true;
  }
 }
 console.log(JSON.stringify(result));
 if(result.state!=='idle-preparation-verified')process.exitCode=1;
}catch{console.log(JSON.stringify({schema:1,state:'idle-preparation-blocked',stage:'registered-runtime',startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false}));process.exitCode=1;}
