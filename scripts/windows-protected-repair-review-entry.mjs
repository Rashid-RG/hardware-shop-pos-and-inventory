import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {inspectWindowsRepairRuntime,assertNativeRepairRuntime} from './windows-repair-runtime-binding.mjs';
import {reviewRepairUnderProtection} from './protected-repair-review.mjs';

try {
 const [folder,...extra]=process.argv.slice(2);
 if(process.platform!=='win32'||extra.length||!/^repair-preparation-[a-f0-9]{32}$/.test(folder||'')||process.env.ARS_RUNTIME_ROOT!==undefined){
  throw Error('A managed Windows repair folder is required.');
 }
 const loc=installedStartupLocations();
 const toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const native=createWindowsNativeHost({loc,toolProject});
 const result=await native.withMutex(async()=>{
  const runtime=inspectWindowsRepairRuntime(loc,toolProject);
  assertNativeRepairRuntime(runtime,await native.observeRepairRuntime());
  // The legacy preparation plan is not compatible with a permanent runtime.
  // Do not read stale release-local credentials while that plan is being adapted.
  if(runtime.mode!=='legacy')throw Error('Permanent runtime repair preparation requires its dedicated backup plan.');
  const database=await createInstalledDatabaseHost({
   loc:{...loc,runtime:runtime.runtime},
   native:{assertMutex:native.assertMutex,observeNativeDatabase:native.observeRepairDatabase},
   Client:pg.Client,parseEnv:dotenv.parse
  });
  await database.verifyDatabase();
  let shutdownDigest;
  return reviewRepairUnderProtection(database.createClient(),database.expected.database,{
   expectedIdentity:database.expected,
   async readPlan(){
    const observation=await native.reviewRepairPlan(folder);
    if(observation.plan?.repairFolder!==folder||typeof observation.shutdownDigest!=='string'||!/^([A-F0-9]{64}):[A-F0-9]{64}$/.test(observation.shutdownDigest)||
       (shutdownDigest!==undefined&&shutdownDigest!==observation.shutdownDigest)){
     throw Error('Managed shutdown or repair evidence changed.');
    }
    shutdownDigest=observation.shutdownDigest;
    if(await native.assertMutex()!==true||await database.assertConfiguration()!==true){
     throw Error('Installed protection or configuration changed.');
    }
    return observation.plan;
   },
   async verifyEvidence(){
    return await native.assertMutex()===true&&await database.assertConfiguration()===true;
   }
  });
 });
 process.stdout.write(JSON.stringify(result)+'\n');
} catch {
 process.stderr.write('Protected repair review blocked by installation, shutdown, database, or repair evidence.\n');
 process.exitCode=1;
}
