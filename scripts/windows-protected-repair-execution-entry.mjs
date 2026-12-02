// Internal installed repair entry. Production policy remains disabled.
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createWindowsRepairProcessLifecycle} from './windows-repair-process-lifecycle.mjs';
import {runProtectedRepair} from './windows-repair-execution.mjs';
import {windowsRepairExecutionEnabled,windowsRepairExecutionBlocker} from './windows-repair-startup-policy.mjs';
try{
 if(!windowsRepairExecutionEnabled)throw Error(windowsRepairExecutionBlocker);
 const [folder,mode,...extra]=process.argv.slice(2);
 if(process.platform!=='win32'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder||'')||!['execute','recover'].includes(mode)||extra.length||process.env.ARS_RUNTIME_ROOT!==undefined)throw Error('Managed repair request required.');
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const native=createWindowsNativeHost({loc,toolProject});
 const database=await createInstalledDatabaseHost({loc:{...loc,runtime:toolProject},native:{assertMutex:native.assertMutex,observeNativeDatabase:native.observeRepairDatabase},Client:pg.Client,parseEnv:dotenv.parse});
 const lifecycle=createWindowsRepairProcessLifecycle({loc,native,database});
 const result=await runProtectedRepair({state:loc.state,folder,native:{...native,...lifecycle},database,recover:mode==='recover'});
 process.stdout.write(JSON.stringify({schema:1,kind:'windows-protected-repair-execution',status:result,maintenanceRetained:true,activationAllowed:false,businessTrafficAllowed:false})+'\n');
}catch(error){
 process.stderr.write((!windowsRepairExecutionEnabled?windowsRepairExecutionBlocker:'Repair blocked; retain all maintenance evidence.')+'\n');
 process.exitCode=1;
}
