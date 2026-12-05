// Read-only Windows desktop launcher resolver. The backend re-verifies the
// terminal receipt and actual database under its own startup gate.
import {inspectOperationalRelease} from './installed-operational-restart.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
try{
 if(process.platform!=='win32')throw Error('Windows launcher required.');
 if(process.argv.length>3)throw Error('Unexpected release resolution arguments.');
 const r=await inspectOperationalRelease(installedStartupLocations(),async()=>true,process.argv[2]);
 console.log(JSON.stringify(r?{managed:true,project:r.release.project,runtime:r.runtime,version:r.release.version,serverDigest:r.release.serverDigest}:{managed:false}));
}catch{console.error('Installed release selection blocked. Contact RS Nextward support.');process.exitCode=1;}
