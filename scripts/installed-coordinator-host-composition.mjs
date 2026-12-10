// Shared protected host composition; not a public activation entry.
import {createFinalCompatibilityHost} from './installed-final-compatibility.mjs';
import {validateCompatibilityPrerequisites} from './installed-coordinator-preflight.mjs';
export function composeInstalledCoordinatorHost({loc,toolProject,native,database,releaseHost,mintFds,windowsImages,correctedToolkit}={}){
 if(!native||!database||!releaseHost||typeof native.assertMutex!=='function'||typeof database.assertConfiguration!=='function'||typeof releaseHost.verifyRelease!=='function')throw Error('Verified installed coordinator adapters required.');
 if(correctedToolkit!==undefined&&loc?.platform!=='win32')throw Error('Corrected Windows toolkit requires Windows.');
 validateCompatibilityPrerequisites(loc?.platform,windowsImages);
 // Never open a second database connection while the final backup is fenced.
 const assertInstallation=async()=>await native.assertMutex()===true&&await database.assertConfiguration()===true;
 const verifyFinalCompatibility=createFinalCompatibilityHost({loc,toolProject,native,releaseHost,mintFds,windowsImages,correctedToolkit});
 return Object.freeze({...native,...database,...releaseHost,assertInstallation,verifyFinalCompatibility,
  async withMutex(work){if(await native.assertMutex()!==true)throw Error('Native mutex lost.');return work();}
 });
}
