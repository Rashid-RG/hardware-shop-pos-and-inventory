// Composes real private process authentication with the shared protected
// transaction adapter. Release resolution and verification remain native
// installed responsibilities; this module cannot change the release pointer.
import {recordInstalledStartupAttempt,installedStartupLocations} from './installed-startup-evidence.mjs';
import {launchInstalledProtectedProcess,ProtectedChildExitUnconfirmedError} from './installed-protected-process.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function createInstalledProcessLifecycle({expected,resolveRelease,verifyRelease,observeSession,environmentForRelease,locations=installedStartupLocations,recordAttempt=recordInstalledStartupAttempt,launch=launchInstalledProtectedProcess}={}){
 if(!expected||![resolveRelease,verifyRelease,observeSession,environmentForRelease,locations,recordAttempt,launch].every(x=>typeof x==='function'))throw Error('Trusted installed process lifecycle dependencies required.');
 let active=null,transition=false,uncertainExit=false;
 const match=(r,b)=>!!r&&!!b&&r.pid===b.pid&&r.digest===b.digest;
 const owned=auth=>active&&auth?.processPid===active.binding.pid&&auth.digest===active.binding.digest;
 return Object.freeze({
  async authenticateChild(binding){
   if(!active||!match(binding,active.binding))throw Error('No matching protected child.');
   return active.authenticate(binding);
  },
  async verifyChildStopped(auth){
   if(!owned(auth))return false;
   const stopped=await active.stopped(auth);
   if(stopped===true){active=null;return true;}
   return false;
  },
  async startProtected(target,journal,scope){
   if(transition||active||uncertainExit||!hex(target)||!scope?.signal||typeof scope.assertActive!=='function')throw Error('Protected child already exists or startup invalid.');
   const attempt=journal?.phase==='candidate-selected'&&journal.candidate===target?'candidate':journal?.phase==='previous-selected'&&journal.previous===target?'previous':null;
   if(!attempt||!hex(journal.revision))throw Error('Selected journal phase and revision required for protected child.');
   transition=true;
   try{
    const release=await resolveRelease(target,journal);
    if(release?.digest!==target||!hex(release.serverDigest)||typeof release.project!=='string'||typeof release.version!=='string')throw Error('Verified selected release unavailable.');
    const verify=async b=>await verifyRelease(b,journal,scope)===true;
    if(await scope.assertActive()!==true||!await verify(release))throw Error('Selected release protection unavailable.');
    const environment=await environmentForRelease(release);
    await recordAttempt(locations(),{scope,journal,project:release.project,version:release.version,serverDigest:release.serverDigest,releaseDigest:target,attempt,verifyRelease:verify});
    try{
     active=await launch({...release,id:journal.id,attempt,revision:journal.revision,expected,scope,observeSession,environment,verifyRelease:verify,port:3000});
    }catch(error){
     // The transport may have spawned a process before authentication.
     // A missing handle is not a verified stop when its cleanup failed.
     if(error instanceof ProtectedChildExitUnconfirmedError)uncertainExit=true;
     throw error;
    }
    if(!active?.binding||active.binding.digest!==target)throw Error('Protected child binding mismatch.');
    await scope.transferToChild(active.binding,auth=>active.accept(auth));
    await scope.allowChildInitialization(auth=>active.acknowledge(auth));
    return await active.ready();
   }finally{transition=false;}
  },
  async verifyReadiness(receipt){
   if(!active||!match(receipt,active.binding))return false;
   const observed=await active.ready();
   return match(observed,receipt);
  },
  async verifyCommitReadiness(auth,receipt){
   if(!owned(auth)||!match(receipt,active.binding))return false;
   return active.verifyCommitReadiness(auth,receipt);
  },
  async stopProtectedChild(receipt){
   if(!active||!match(receipt,active.binding))return false;
   return active.stop(receipt);
  },
  async stopFailedChild(auth){
   if(!owned(auth))return false;
   return active.stop(active.binding);
  },
  // Called after a recovered candidate has been independently reclaimed.
  // Never treat an untracked process or active private child as stopped.
  async noProtectedChild(){return active===null&&!transition&&!uncertainExit;}
 });
}
