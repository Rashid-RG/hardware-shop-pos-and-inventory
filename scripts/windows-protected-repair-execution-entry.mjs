// Internal installed repair entry. Production policy remains disabled.
import {realpath} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {inspectWindowsRepairRuntime,assertNativeRepairRuntime} from './windows-repair-runtime-binding.mjs';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createWindowsRepairProcessLifecycle} from './windows-repair-process-lifecycle.mjs';
import {finalizeRepairRestart,verifyRepairRestartBackup} from './windows-repair-restart-closure.mjs';
import {prepareRepairRestart} from './windows-repair-restart-preparation.mjs';
import {inspectRepairCompletion} from './windows-repair-completion.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertMaintenanceClusterMatch,readProtectedMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
import {runProtectedRepair} from './windows-repair-execution.mjs';
import {windowsRepairExecutionEnabled,windowsRepairExecutionBlocker} from './windows-repair-startup-policy.mjs';
try{
 const [folder,mode,...extra]=process.argv.slice(2);
 if(folder==='--status'&&mode===undefined&&!extra.length){
  process.stdout.write(JSON.stringify({schema:1,kind:'windows-repair-execution-policy',enabled:windowsRepairExecutionEnabled,blocker:windowsRepairExecutionEnabled?null:windowsRepairExecutionBlocker})+'\n');
 }else{
 if(!['review-completion','prepare-restart'].includes(mode)&&!windowsRepairExecutionEnabled)throw Error(windowsRepairExecutionBlocker);
 if(process.platform!=='win32'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder||'')||!['execute','recover','review-completion','prepare-restart','finalize-restart'].includes(mode)||(mode==='finalize-restart'?extra.length!==1||!/^[a-f0-9]{64}$/.test(extra[0]):extra.length!==0)||process.env.ARS_RUNTIME_ROOT!==undefined)throw Error('Managed repair request required.');
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const native=createWindowsNativeHost({loc,toolProject});
 const runtime=inspectWindowsRepairRuntime(loc,toolProject);
 // Permanent storage is independently identified, but the old preparation
 // and backup receipts are legacy-only. Do not mutate those installations.
 if(runtime.mode!=='legacy')throw Error('Permanent runtime requires its dedicated repair preparation and backup workflow.');
 const assertRuntime=async()=>{
  if(await native.assertMutex()!==true||!isDeepStrictEqual(inspectWindowsRepairRuntime(loc,toolProject),runtime))throw Error('Repair runtime mapping changed.');
  assertNativeRepairRuntime(runtime,await native.observeRepairRuntime());
  return true;
 };
 const originalDatabase=await createInstalledDatabaseHost({loc:{...loc,runtime:runtime.runtime},native:{assertMutex:native.assertMutex,observeNativeDatabase:native.observeRepairDatabase},Client:pg.Client,parseEnv:dotenv.parse});
 const database=Object.freeze({...originalDatabase,
  async verifyDatabase(){await assertRuntime();return originalDatabase.verifyDatabase();},
  async assertConfiguration(){
   // Lightweight stable mapping check on each protection heartbeat. The
   // native SID and path observation runs before the database session.
   if(!isDeepStrictEqual(inspectWindowsRepairRuntime(loc,toolProject),runtime))throw Error('Repair runtime mapping changed.');
   return originalDatabase.assertConfiguration();
  }
 });
 if(['review-completion','prepare-restart','finalize-restart'].includes(mode)){
  const result=await native.withMutex(async()=>{
   if(await database.verifyDatabase()!==true||await native.assertStopped()!==true)throw Error('Repair completion review unavailable.');
   const client=database.createClient();
   return withMaintenanceSession(client,database.expected.database,session=>withMaintenanceTableFence(client,session,async scope=>{
    assertMaintenanceClusterMatch(database.expected,await readProtectedMaintenanceClusterIdentity(client,scope));
    const reviewScope=Object.freeze({...scope,assertActive:async()=>{await scope.assertActive();return true;}});
    const operation=mode==='finalize-restart'?finalizeRepairRestart:mode==='prepare-restart'?prepareRepairRestart:inspectRepairCompletion;
    const reviewed=await operation({loc,folder,project:toolProject,scope:reviewScope,expected:database.expected,
     ...(mode==='finalize-restart'?{confirmation:'RESTART VERIFIED REPAIR',preparationDigest:extra[0],verifyBackup:(p,scope)=>verifyRepairRestartBackup(loc,p,scope)}:{}),
     assertStopped:async()=>await native.assertMutex()===true&&await database.assertConfiguration()===true&&await native.assertStopped()===true});
    if(!reviewed)throw Error('No completed repair to review.');
    return reviewed;
   }));
  });
  process.stdout.write(JSON.stringify(result)+'\n');
 }else{
 const lifecycle=createWindowsRepairProcessLifecycle({loc,native,database});
 const result=await runProtectedRepair({state:loc.state,folder,native:{...native,...lifecycle},database,recover:mode==='recover'});
 process.stdout.write(JSON.stringify({schema:1,kind:'windows-protected-repair-execution',...result})+'\n');
 }
 }
}catch(error){
 process.stderr.write((!windowsRepairExecutionEnabled&&!['review-completion','prepare-restart'].includes(process.argv[3])?windowsRepairExecutionBlocker:'Repair blocked; retain all maintenance evidence.')+'\n');
 process.exitCode=1;
}
