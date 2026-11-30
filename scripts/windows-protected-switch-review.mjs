// Installed Windows protected review only. Never starts a POS or changes a release.
import pg from 'pg';
import dotenv from 'dotenv';
import {realpathSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readProtectedSwitchBinding} from './windows-protected-switch-binding.mjs';
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertMaintenanceClusterMatch,readProtectedMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
async function main(){
 if(process.platform!=='win32'||process.argv.length!==4||!process.env.LOCALAPPDATA||process.env.ARS_RUNTIME_ROOT!==undefined)throw Error('Installed Windows review required.');
 const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
 const state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor');
 const [recoveryId,intentDigest]=process.argv.slice(2);
 const inspect=()=>readProtectedSwitchBinding(root,state,recoveryId,intentDigest);
 const initial=inspect(),config=resolveWindowsMaintenanceDatabase(dotenv.parse(initial.configRaw));
 if(config.database!==initial.expected.database)throw Error('Configured database differs from retained binding.');
 const client=new pg.Client(config.connection);
 const result=await withMaintenanceSession(client,config.database,session=>withMaintenanceTableFence(client,session,async fence=>{
  const check=async()=>{
   await fence.assertActive();
   const current=inspect();
   for(const key of ['intentDigest','proposalDigest','receiptDigest','maintenanceDigest','configDigest'])if(current[key]!==initial[key])throw Error('Switch binding changed.');
   assertMaintenanceClusterMatch(initial.expected,current.expected);
   await fence.assertActive();
  };
  const scope=Object.freeze({owner:fence.owner,signal:fence.signal,assertActive:check});
  await check();
  assertMaintenanceClusterMatch(initial.expected,await readProtectedMaintenanceClusterIdentity(client,scope));
  await check();
  return {schema:1,kind:'windows-protected-switch-review',intentDigest,proposalDigest:initial.proposalDigest,receiptDigest:initial.receiptDigest,database:config.database,maintenanceLocksObserved:true,publicTableLocksObserved:true,activationAllowed:false,startupAllowed:false,rollbackAllowed:false,continuousExclusionVerified:false};
 }));
 // Locks have been released. This is historical observation, not authorization.
 console.log(JSON.stringify(result));
}
main().catch(()=>{console.error('Protected Windows switch review blocked. Maintenance evidence retained.');process.exitCode=1;});
