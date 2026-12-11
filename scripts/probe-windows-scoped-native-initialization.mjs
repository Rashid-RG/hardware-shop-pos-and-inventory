// Read-only physical acceptance probe. Reuse the registered and signed
// candidate, authenticate the exact execution-mode worker, and exit before
// any migration transaction or lifecycle request. No hold is created.
import {readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {assertScopedMigrationAcceptance} from './windows-coordinator-migration-execution-policy.mjs';
try{
 const [version,supportDirectory,...extra]=process.argv.slice(2);
 if(extra.length||!isAbsolute(supportDirectory||'')||version!=='1.0.16')throw Error('Exact scoped acceptance probe required.');
 const loc=installedStartupLocations();
 const toolProject=JSON.parse(await readFile(join(loc.state,'runtime-registration.json'),'utf8')).project;
 assertScopedMigrationAcceptance({loc,toolProject,version});
 const native=createWindowsNativeHost({loc,toolProject,migrationReview:{version,supportDirectory},migrationExecution:'INSTALL VERIFIED COORDINATOR MIGRATION',acceptanceOnly:true,onProgress:stage=>console.log(JSON.stringify({schema:1,stage}))});
 const result=await native.withMutex(async()=>{
  if(await native.assertMutex()!==true)throw Error('Native mutex not verified.');
  return {schema:1,kind:'scoped-native-initialization-probe',handshakeVerified:true,mutexVerified:true,activationAllowed:false,migrationAllowed:false};
 });
 console.log(JSON.stringify(result));
}catch(error){console.error('Native initialization probe blocked: '+error.message);process.exitCode=1;}
