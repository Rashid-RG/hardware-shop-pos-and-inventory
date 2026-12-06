// Desktop diagnostic only. Acquire the real native mutex, read the
// retained transaction and print a redacted classification. No mutation.
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {inspectInstalledRecovery} from './installed-recovery-review.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createMintNativeHost} from './mint-installed-native-host.mjs';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
try{
 if(process.argv.length!==2)throw Error('No recovery path or ID may be supplied.');
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const native=loc.platform==='win32'?createWindowsNativeHost({loc,toolProject}):createMintNativeHost({loc,toolProject,fds:[3,4]});
 const result=await native.withMutex(()=>inspectInstalledRecovery(loc,native.assertMutex));
 process.stdout.write(JSON.stringify(result)+'\n');
}catch{
 process.stdout.write(JSON.stringify({schema:1,kind:'installed-recovery-review',state:'manual-review',reason:'review-unavailable',activationAllowed:false,recoveryAuthorized:false,operationalReady:false})+'\n');
 process.exitCode=1;
}
