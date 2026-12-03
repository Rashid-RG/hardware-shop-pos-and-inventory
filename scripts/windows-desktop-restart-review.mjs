// Read-only review. The native launcher owns the Windows mutex, checks the
// previous OS boot and process, and retains the record. This CLI never moves
// files, clears incidents, repairs data, or grants update activation.
import path from 'node:path';
import fs from 'node:fs';
import {Client} from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {installedDatabaseConnection} from './installed-database-host.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {inspectDesktopRestartCheckpoint,verifyDesktopSessionDatabase,readDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {isDeepStrictEqual} from 'node:util';
try{
 if(process.platform!=='win32'||process.argv.length!==3)throw Error('Windows desktop restart review required.');
 const loc=installedStartupLocations(),project=fs.realpathSync(process.cwd()),version=process.argv[2];
 const first=inspectDesktopRestartCheckpoint(loc,project,version);
 const config=readDesktopEvidence(path.join(loc.runtime,'.env.local'));
 if(config.digest!==first.binding.configurationDigest)throw Error('Desktop configuration changed.');
 const c=new Client(installedDatabaseConnection('win32',dotenv.parse(config.raw)));
 await withMaintenanceSession(c,'hardware_pos_ars',async scope=>{
  await verifyDesktopSessionDatabase(c,first.binding);
  await withMaintenanceTableFence(c,scope,async fence=>{
   const activity=await c.query("SELECT (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible, NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet");
   if(activity.rows.length!==1||activity.rows[0].visible!==true||activity.rows[0].quiet!==true)throw Error('Database session exclusion not verified.');
   await verifyDesktopSessionDatabase(c,first.binding);
   if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
   await fence.assertActive();
  });
 });
 if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
 console.log(JSON.stringify({schema:1,kind:'windows-desktop-restart-review',recordDigest:first.recordDigest,checkpointDigest:first.checkpointDigest,checkpointName:first.checkpointName,pid:first.pid,startedUtc:first.startedUtc,phase:first.phase,databaseVerified:true,activationAllowed:false}));
}catch{console.error('Previous desktop session could not be verified. Retain all evidence and use recovery review.');process.exitCode=1;}
