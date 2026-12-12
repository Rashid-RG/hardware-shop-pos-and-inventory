// Explicit owner-run test transition. Signed prepared toolkit, exact test
// fingerprint, one retained rollback, no production feed or trust change.
import {readFile,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {createHash} from 'node:crypto';
import pg from 'pg';
import dotenv from 'dotenv';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {createInstalledReleaseHost} from './installed-release-host.mjs';
import {composeInstalledCoordinatorHost} from './installed-coordinator-host-composition.mjs';
import {orchestrateInstalledUpdate} from './installed-update-orchestrator.mjs';
import {assertFreshCoordinatorPreflight,resolveCurrentInstalledRelease} from './installed-coordinator-preflight.mjs';
import {assertManagedTest,managedTestPrevious,managedTestVersion} from './windows-managed-test-transition-policy.mjs';
const exact=(v,m)=>{if(!v)throw Error(m);};
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const hash=b=>createHash('sha256').update(b).digest('hex');
async function execute(){
 exact(process.platform==='win32'&&process.argv.length===2,'Fixed test transition entry required.');
 for(const k of Object.keys(process.env))exact(!(/^(NODE_OPTIONS|NODE_PATH|NODE_CHANNEL_FD|NODE_UNIQUE_ID|ARS_RUNTIME_ROOT|DOCKER_HOST|DOCKER_CONTEXT|DOCKER_TLS_VERIFY|DOCKER_CERT_PATH)$/i.test(k)||/^ARS_(INSTALLED_|CI_|INCIDENT_|REPAIR_|CLOUD_PROTECTED_|DESKTOP_SHUTDOWN_|INTERRUPTED_READINESS_)/i.test(k))||!process.env[k],'Custom process environment requires review.');
 const loc=installedStartupLocations(),reg=join(loc.state,'runtime-registration.json');
 const toolProject=JSON.parse(await readFile(reg,'utf8')).project;
 const previousProject=join(loc.state,'prepared-releases',managedTestPrevious.version),candidateProject=join(loc.state,'prepared-releases',managedTestVersion);
 exact(same(await realpath(fileURLToPath(new URL('../',import.meta.url))),candidateProject),'Signed managed test candidate required.');
 const assertScope=async()=>{
  assertManagedTest({loc,toolProject,version:managedTestVersion});
  exact(hash(await readFile(join(loc.control,'installed-operational-release.json')))==='e816bc7fa27628d43167595328ae6701e9382a7f5a433091f124316464166a05','Exact rollback receipt differs.');
  exact(hash(await readFile(join(loc.runtime,'.env.local')))==='aeb99a3db6574b53eb17012e02755b0a2ad01ff44c91973aa4c9229562cc045d','Permanent configuration differs.');
  await assertFreshCoordinatorPreflight(loc);
 };
 await assertScope();
 const report=stage=>console.log(JSON.stringify({schema:1,stage}));
 const native=createWindowsNativeHost({loc,toolProject,managedTest:true,onProgress:report});
 await native.withMutex(async()=>{
  await assertScope();
  exact(await native.assertNativeService()===true,'Original registered launcher unavailable.');
  const current=await resolveCurrentInstalledRelease(loc,toolProject,native.assertMutex);
  exact(same(current.project,previousProject)&&current.version===managedTestPrevious.version,'Previous selection differs.');
  const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
  exact(await database.verifyDatabase()===true&&database.expected.database==='hardware_pos_ars'&&database.expected.databaseOid==='16384'&&database.expected.systemIdentifier==='7717629327621038114','Exact test database differs.');
  report('checking-release-pair');
  const releaseHost=createInstalledReleaseHost({loc,native,previousProject,previousVersion:managedTestPrevious.version,candidateVersion:managedTestVersion});
  const {previous,candidate}=await releaseHost.resolvePair();
  exact(Object.keys(managedTestPrevious).every(k=>previous[k]===managedTestPrevious[k]),'Exact previous signed release differs.');
  const ready=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(10000)}).then(r=>{exact(r.ok,'Previous POS not ready.');return r.json();});
  exact(ready.ok===true&&ready.operationalReady===true&&ready.businessTrafficAllowed===true&&ready.buildVersion===previous.version&&ready.database==='reachable','Keep the previous POS at login.');
  report('preparing-compatibility-images');
  const windowsImages=await native.prepareCompatibilityImages(previous,candidate,true);
  report('preflight-reviewed');
  const rl=createInterface({input:process.stdin,output:process.stdout});
  let answer;try{answer=await rl.question('TEST PC ONLY. Type INSTALL VERIFIED TEST UPDATE 1.0.21 or press Enter to cancel: ');}finally{rl.close();}
  if(answer!=='INSTALL VERIFIED TEST UPDATE 1.0.21'){console.log('Cancelled before shutdown or update hold.');return;}
  await assertScope();
  const latest=await resolveCurrentInstalledRelease(loc,toolProject,native.assertMutex);
  exact(same(latest.project,previousProject)&&latest.version===previous.version&&await database.verifyDatabase()===true,'Current selection or database changed.');
  const host=composeInstalledCoordinatorHost({loc,toolProject,native,database,releaseHost,windowsImages,correctedToolkit:candidate});
  process.env.ARS_RUNTIME_ROOT=loc.runtime;
  try{
   const result=await orchestrateInstalledUpdate({loc,host,previous,candidate,expected:database.expected,toolProject,confirmation:'INSTALL VERIFIED UPDATE',onProgress:r=>console.log(JSON.stringify(r))});
   console.log(JSON.stringify(result));
   exact(result?.status==='completed'&&result.version===managedTestVersion&&result.operationalReady===true,'Update not confirmed operational.');
   console.log('SUCCESS: selected candidate reports operational readiness. Leave the login screen open.');
  }finally{delete process.env.ARS_RUNTIME_ROOT;}
 });
}
if(process.argv[1]&&same(fileURLToPath(import.meta.url),process.argv[1]))execute().catch(e=>{console.error('STOPPED: '+e.message);process.exitCode=1;});
