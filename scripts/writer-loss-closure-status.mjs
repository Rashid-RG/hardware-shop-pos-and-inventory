// Read-only graphical recovery closure status.
import {inspectWriterLossClosure,inspectInterruptedWriterRestart} from './writer-loss-closure.mjs';
import {inspectColdStart} from './writer-loss-cold-start.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {resolve} from 'node:path';
import {assertNoUnsettledIdlePublication} from './idle-operational-publication.mjs';
if(process.argv.length!==3){console.error('Expected registered runtime.');process.exitCode=1;}
else {
 const loc=installedStartupLocations(),root=resolve(process.argv[2]);
 // The original loss marker may have been archived before a crash. Report
 // the unfinished publication rather than incorrectly saying no incident.
 try{assertNoUnsettledIdlePublication(root);}
 catch{
  console.log(JSON.stringify({schema:1,state:'idle-publication-unsettled',startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false}));
  process.exit(0);
 }
 if((process.platform==='win32'?root.toLowerCase()===loc.runtime.toLowerCase():root===loc.runtime)){
  const cold=inspectColdStart(loc);
  if(cold.state!=='no-cold-start'){console.log(JSON.stringify(cold));process.exit(0);}
 }
 const restart=inspectInterruptedWriterRestart(process.argv[2]);
 console.log(JSON.stringify(restart.state==='no-restart-pending'?inspectWriterLossClosure(process.argv[2]):restart));
}
