// Read-only Windows desktop launcher resolver. The backend re-verifies the
// terminal receipt and actual database under its own startup gate.
import {inspectOperationalRelease} from './installed-operational-restart.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
try{
 if(process.platform!=='win32')throw Error('Windows launcher required.');
 if(process.argv.length>3)throw Error('Unexpected release resolution arguments.');
 // Maintenance review is observation only. In particular it cannot consume
 // a cold-start authorization or bypass an interrupted update marker.
 const maintenance=process.argv[2]==='--maintenance-review';
 const r=await inspectOperationalRelease(installedStartupLocations(),async()=>true,maintenance?undefined:process.argv[2]);
 if(maintenance){
  console.log(JSON.stringify(r?{schema:1,kind:'maintenance-release-observation',managed:true,project:r.release.project,runtime:r.runtime,version:r.release.version,digest:r.release.digest,serverDigest:r.release.serverDigest,executionAllowed:false}:{schema:1,kind:'maintenance-release-observation',managed:false,executionAllowed:false}));
 }else console.log(JSON.stringify(r?{managed:true,project:r.release.project,runtime:r.runtime,version:r.release.version,serverDigest:r.release.serverDigest}:{managed:false}));
}catch{console.error('Installed release selection blocked. Contact RS Nextward support.');process.exitCode=1;}
