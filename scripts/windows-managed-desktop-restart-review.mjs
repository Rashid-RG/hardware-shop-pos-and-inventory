// Managed restart review with retention of resolved checkout evidence. Native caller owns launcher mutex,
// verifies the signed selected release and proves the prior process absent.
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {Client} from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {installedDatabaseConnection} from './installed-database-host.mjs';
import {reviewStoppedCheckout} from './windows-desktop-restart-protection.mjs';
import {readDesktopEvidence,restartCheckpointName,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {inspectManagedDesktopRestartCheckpoint} from './windows-managed-desktop-session-binding.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
async function main(){
 if(process.platform!=='win32'||process.argv.length!==3)throw Error('Windows selected restart review required.');
 const loc=installedStartupLocations(),project=fs.realpathSync(process.cwd()),version=process.argv[2];
 const config=readDesktopEvidence(path.join(loc.runtime,'.env.local'));
 const c=new Client(installedDatabaseConnection('win32',dotenv.parse(config.raw)));
 const instance=parseDesktopEvidence(readDesktopEvidence(path.join(loc.control,'instance.json'),8192));
 const previous=parseDesktopEvidence(readDesktopEvidence(path.join(loc.control,restartCheckpointName(loc.control,instance.pipe))));
 const evidence=previous.phase==='busy'&&(previous.checkout||previous.operation)?await reviewStoppedCheckout(c,loc,project,version,config.digest,true):await withMaintenanceSession(c,'hardware_pos_ars',scope=>withMaintenanceTableFence(c,scope,fence=>withExclusiveDesktopReview(c,fence,async strict=>{
  const first=await inspectManagedDesktopRestartCheckpoint(c,loc,project,version);
  if(config.digest!==first.binding.configurationDigest)throw Error('Managed configuration differs.');
  await strict.assertActive();
  if(!isDeepStrictEqual(first,await inspectManagedDesktopRestartCheckpoint(c,loc,project,version)))throw Error('Managed restart evidence changed.');
  return first;
 })));
 console.log(JSON.stringify({schema:1,kind:'windows-managed-desktop-restart-review',recordDigest:evidence.recordDigest,checkpointDigest:evidence.checkpointDigest,checkpointName:evidence.checkpointName,pid:evidence.pid,startedUtc:evidence.startedUtc,phase:evidence.phase,previousPhase:evidence.previousPhase,operationDisposition:evidence.operationDisposition,checkoutDisposition:evidence.checkoutDisposition,automaticReplayAllowed:false,selectionDigest:evidence.binding.selectionDigest,operationalReceiptDigest:evidence.binding.operationalReceiptDigest,releaseDigest:evidence.binding.releaseDigest,serverDigest:evidence.binding.serverDigest,databaseVerified:true,activationAllowed:false}));
}
try{await main();}catch{console.error('Selected desktop session not proven settled. All records retained.');process.exitCode=1;}
