// Read-only launch eligibility. Never removes evidence or starts a process.
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {assertUnattemptedColdLaunch} from './writer-loss-cold-start.mjs';
try{
 if(process.argv.length!==3||assertUnattemptedColdLaunch(installedStartupLocations(),process.argv[2])!==true)throw Error('Cold launch blocked.');
}catch{console.error('Recovery startup is not authorized. Retained evidence was not changed.');process.exitCode=1;}
