// Read-only review. The native launcher owns the Windows mutex, checks the
// previous OS boot and process, and retains the record. This CLI never moves
// files, clears incidents, repairs data, or grants update activation.
import path from 'node:path';
import fs from 'node:fs';
import {Client} from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {installedDatabaseConnection} from './installed-database-host.mjs';
import {inspectDesktopRestartCheckpoint,observeDesktopRestartEvidence,readDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {reviewDesktopRestartUnderProtection,observeBlockedDesktopUnderProtection} from './windows-desktop-restart-protection.mjs';
async function main(){
 const businessReview=process.argv.length===4&&process.argv[3]==='--business-review';
 if(process.platform!=='win32'||(process.argv.length!==3&&!businessReview))throw Error('Windows desktop restart review required.');
 const loc=installedStartupLocations(),project=fs.realpathSync(process.cwd()),version=process.argv[2];
 let first;
 try{first=inspectDesktopRestartCheckpoint(loc,project,version);}
 catch(error){
  if(!['ARS-DESKTOP-CHECKPOINT-BUSY','ARS-DESKTOP-COMMIT-INTENT'].includes(error?.code))throw error;
  const blocked=observeDesktopRestartEvidence(loc,project,version);
  const config=readDesktopEvidence(path.join(loc.runtime,'.env.local'));
  if(config.digest!==blocked.binding.configurationDigest)throw Error('Desktop configuration changed.');
  const client=new Client(installedDatabaseConnection('win32',dotenv.parse(config.raw)));
  let observation;
  try{observation=await observeBlockedDesktopUnderProtection(client,loc,project,version,blocked,{businessReview});}
  catch{throw error;}
  console.log(JSON.stringify({schema:1,kind:'windows-desktop-restart-blocked',code:error.code,startupAllowed:false,observation}));
  // Let redirected JSON output drain; observation cannot authorize startup.
  process.exitCode=1;
  return;
 }
 if(businessReview)throw Error('No blocked desktop session to review.');
 const config=readDesktopEvidence(path.join(loc.runtime,'.env.local'));
 if(config.digest!==first.binding.configurationDigest)throw Error('Desktop configuration changed.');
 const c=new Client(installedDatabaseConnection('win32',dotenv.parse(config.raw)));
 await reviewDesktopRestartUnderProtection(c,loc,project,version,first);
 console.log(JSON.stringify({schema:1,kind:'windows-desktop-restart-review',recordDigest:first.recordDigest,checkpointDigest:first.checkpointDigest,checkpointName:first.checkpointName,pid:first.pid,startedUtc:first.startedUtc,phase:first.phase,databaseVerified:true,activationAllowed:false}));
}
try{await main();}catch(error){
 // Fixed diagnostic only. No raw exception, credential, or startup authority.
 if(['ARS-DESKTOP-CHECKPOINT-BUSY','ARS-DESKTOP-COMMIT-INTENT'].includes(error?.code))console.log(JSON.stringify({schema:1,kind:'windows-desktop-restart-blocked',code:error.code,startupAllowed:false}));
 console.error('Previous desktop session could not be verified. Retain all evidence and use recovery review.');process.exitCode=1;
}
