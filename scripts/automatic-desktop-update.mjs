// Background preparation is not authorization to install. The native
// coordinator still owns all shutdown, backup, release and recovery gates.
import {join,isAbsolute} from 'node:path';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';

// A selected release may prepare later offers only when the original fresh
// installer declared this protocol in its retained package manifest. A
// migrated/legacy coordinator stays on its existing manual path. This is
// preparation eligibility only; native installation still re-verifies all
// executable, signed release, mutex, database and operator approval gates.
export function supportsManagedAutomaticPreparation(loc){
 try{
  if(loc?.platform!=='win32'||!isAbsolute(loc.state)||loc.control!==join(loc.state,'desktop-control')||loc.runtime!==join(loc.state,'runtime'))return false;
  const registrationPath=join(loc.state,'runtime-registration.json');
  const identityPath=join(loc.state,'installation-identity.json');
  const registration=readDesktopEvidence(registrationPath),record=parseDesktopEvidence(registration);
  if(record.kind!=='windows-fresh-runtime-registration'||typeof record.project!=='string'||!isAbsolute(record.project))return false;
  const proof=inspectWindowsPermanentRegistration(loc,record.project);
  const identity=readDesktopEvidence(identityPath);
  if(proof.registrationDigest!==registration.digest||proof.installationIdentityDigest!==identity.digest)return false;
  const manifestPath=join(record.project,'PILOT-FILES.json'),packagePath=join(record.project,'package.json');
  const manifest=readDesktopEvidence(manifestPath,16777216),pkg=readDesktopEvidence(packagePath);
  const manifestDigest=parseDesktopEvidence(identity).packageManifestDigest;
  const packageDigest=parseDesktopEvidence(manifest)['package.json']?.sha256;
  if(typeof manifestDigest!=='string'||manifest.digest!==manifestDigest.toLowerCase()||typeof packageDigest!=='string'||pkg.digest!==packageDigest.toLowerCase())return false;
  if(parseDesktopEvidence(pkg).arsWindowsAutomaticUpdateProtocol!=='fresh-registered-v1')return false;
  return readDesktopEvidence(registrationPath).digest===registration.digest&&readDesktopEvidence(identityPath).digest===identity.digest&&readDesktopEvidence(manifestPath,16777216).digest===manifest.digest&&readDesktopEvidence(packagePath).digest===pkg.digest;
 }catch{return false;}
}

const stable=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
export function createAutomaticDesktopUpdate({download,allowed,idle=()=>true}){
 let attempted,deferred;
 return Object.freeze({
  observe(offer){
   deferred=undefined;
   if(allowed()!==true||offer?.state!=='available'||!stable(offer.version)||attempted===offer.version)return false;
   // Never interfere with an explicit manual operation or resume a cancelled
   // or failed attempt repeatedly while the operator is using the POS.
   const current=download.status();
   if(current.phase!=='idle'&&!(current.version!==offer.version&&['build-staged','backup-ready'].includes(current.phase)))return false;
   // A sale can start during the signed feed read. Remember only the version
   // and require another feed check after the foreground work finishes.
   if(idle()!==true){deferred=offer.version;return false;}
   if(allowed()!==true)return false;
   if(!download.prepareOneClick(offer.version))return false;
   attempted=offer.version;
   return true;
  },
  takeDeferredCheck(details,now=Date.now()){
   if(!deferred||details?.checking!==false)return false;
   if(details.state!=='available'||details.version!==deferred){deferred=undefined;return false;}
   // checkNow coalesces calls for ten seconds. Do not consume a deferred
   // request while that call could still return the previous result.
   const checked=Date.parse(details.checkedAt);
   if(!Number.isFinite(checked)||!Number.isFinite(now)||now-checked<10000)return false;
   if(idle()!==true||allowed()!==true)return false;
   deferred=undefined;
   return true;
  },
  readyVersion(offer){
   if(allowed()!==true||idle()!==true||offer?.state!=='available'||!stable(offer.version))return null;
   const current=download.status();
   return current.version===offer.version&&['build-staged','backup-ready'].includes(current.phase)?offer.version:null;
  }
 });
}
