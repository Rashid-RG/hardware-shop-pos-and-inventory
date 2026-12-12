// Development-only scoped recovery entry. Reuses the exact retained signed
// v1.0.19 toolkit and support; never executes an installation or shutdown.
import {readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {assertScopedMigrationAcceptance} from './windows-coordinator-migration-execution-policy.mjs';
import {inspectInstalledRecovery} from './installed-recovery-review.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {cancelScopedPreShutdown} from './windows-pre-shutdown-cancellation.mjs';
try{
 const [id,supportDirectory,confirmation,...extra]=process.argv.slice(2);
 if(extra.length||!/^[a-f0-9]{32}$/.test(id||'')||!isAbsolute(supportDirectory||'')||confirmation!=='CANCEL VERIFIED PRE-SHUTDOWN MIGRATION')throw Error('Exact cancellation approval required.');
 const loc=installedStartupLocations(),version='1.0.19';
 const toolProject=JSON.parse(await readFile(join(loc.state,'runtime-registration.json'),'utf8')).project;
 assertScopedMigrationAcceptance({loc,toolProject,version});
 const require=createRequire(join(loc.state,'prepared-releases',version,'package.json'));
 const native=createWindowsNativeHost({loc,toolProject,migrationReview:{version,supportDirectory,recoveryId:id},migrationExecution:'RECOVER VERIFIED COORDINATOR MIGRATION',acceptanceOnly:true,onProgress:stage=>console.log(JSON.stringify({schema:1,stage}))});
 const result=await native.withMutex(async()=>{
  assertScopedMigrationAcceptance({loc,toolProject,version});
  const authenticated=await native.authenticatedMigrationObservation();
  if(authenticated.id!==id||authenticated.retainedToolkitVerified!==true)throw Error('Retained toolkit not authenticated.');
  const review=await inspectInstalledRecovery(loc,native.assertMutex,{includeBinding:true});
  const db=await createInstalledDatabaseHost({loc,native,Client:require('pg').Client,parseEnv:require('dotenv').parse});
  const observeRunning=async()=>{
   const {stdout}=await promisify(execFile)(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./observe-windows-original-running.ps1',import.meta.url)),'-Original',toolProject],{timeout:30000,maxBuffer:65536,windowsHide:true});
   return JSON.parse(stdout.replace(/^\uFEFF/,''));
  };
  const observeReady=async()=>{
   const response=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(5000),redirect:'error'});
   if(!response.ok)throw Error('Original application not ready.');
   return response.json();
  };
  console.log(JSON.stringify({schema:1,stage:'checking-pre-shutdown-cancellation-evidence'}));
  return cancelScopedPreShutdown({loc,id,review,assertMutex:native.assertMutex,verifyDatabase:db.verifyDatabase,observeRunning,observeReady,confirmation});
 });
 console.log(JSON.stringify(result));
}catch(error){console.error('Pre-shutdown cancellation blocked: '+error.message);process.exitCode=1;}
