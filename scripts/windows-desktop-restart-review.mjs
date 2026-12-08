// Read-only review. The native launcher owns the Windows mutex, checks the
// previous OS boot and process, and retains the record. This CLI never moves
// files, clears incidents, repairs data, or grants update activation.
import path from 'node:path';
import fs from 'node:fs';
import {Client} from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {installedDatabaseConnection} from './installed-database-host.mjs';
import {inspectDesktopRestartCheckpoint,readDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {reviewDesktopRestartUnderProtection} from './windows-desktop-restart-protection.mjs';
try{
 if(process.platform!=='win32'||process.argv.length!==3)throw Error('Windows desktop restart review required.');
 const loc=installedStartupLocations(),project=fs.realpathSync(process.cwd()),version=process.argv[2];
 const first=inspectDesktopRestartCheckpoint(loc,project,version);
 const config=readDesktopEvidence(path.join(loc.runtime,'.env.local'));
 if(config.digest!==first.binding.configurationDigest)throw Error('Desktop configuration changed.');
 const c=new Client(installedDatabaseConnection('win32',dotenv.parse(config.raw)));
 await reviewDesktopRestartUnderProtection(c,loc,project,version,first);
 console.log(JSON.stringify({schema:1,kind:'windows-desktop-restart-review',recordDigest:first.recordDigest,checkpointDigest:first.checkpointDigest,checkpointName:first.checkpointName,pid:first.pid,startedUtc:first.startedUtc,phase:first.phase,databaseVerified:true,activationAllowed:false}));
}catch(error){
 // Fixed diagnostic only. No raw exception, credential, or startup authority.
 if(error?.code==='ARS-DESKTOP-CHECKPOINT-BUSY')console.log(JSON.stringify({schema:1,kind:'windows-desktop-restart-blocked',code:'ARS-DESKTOP-CHECKPOINT-BUSY',startupAllowed:false}));
 console.error('Previous desktop session could not be verified. Retain all evidence and use recovery review.');process.exitCode=1;
}
