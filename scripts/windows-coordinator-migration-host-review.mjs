// Development review entry only. No shutdown, selection, final backup or activation.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {assertFreshCoordinatorPreflight,resolveCurrentInstalledRelease,validateCompatibilityPrerequisites} from './installed-coordinator-preflight.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledReleaseHost} from './installed-release-host.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
async function readRecord(path){
 const st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>65536||!same(await realpath(path),path))throw Error('Invalid registered observation path.');
 const raw=await readFile(path);
 if(raw.length!==st.size)throw Error('Invalid registered observation size.');
 return {raw,record:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};
}
export async function observeMigrationHost({loc,original,version,native,readiness}={}){
 if(loc?.platform!=='win32'||!isAbsolute(original||'')||!/^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$/.test(version||'')||typeof readiness!=='function')throw Error('Exact Windows migration host review required.');
 return native.withMutex(async()=>{
  if(await native.assertMutex()!==true||await native.assertNativeService()!==true)throw Error('Registered native service not verified.');
  await assertFreshCoordinatorPreflight(loc);
  const current=await resolveCurrentInstalledRelease(loc,original,native.assertMutex);
  if(!same(current.project,original)||current.version!=='1.0.12')throw Error('Original operational release differs.');
  const dbPath=join(loc.control,'database-binding.json');
  const db=await readRecord(dbPath),expected=validateInstalledDatabaseBinding('win32',db.record);
  async function verifyBinding(){
   const actual=await native.observeNativeDatabase();
   if(actual?.schema!==1||actual.activationAllowed!==false||actual.databaseIdentityVerified!==true||Object.keys(expected).some(k=>String(actual[k])!==String(expected[k]))||!(await readRecord(dbPath)).raw.equals(db.raw))throw Error('Original database binding differs.');
  }
  await verifyBinding();
  const releases=createInstalledReleaseHost({loc,native,previousProject:original,previousVersion:current.version,candidateVersion:version});
  const {previous,candidate}=await releases.resolvePair();
  const images=await native.prepareCompatibilityImages(previous,candidate,false);
  validateCompatibilityPrerequisites('win32',images);
  await assertFreshCoordinatorPreflight(loc);
  await verifyBinding();
  if(await native.assertMutex()!==true||await readiness()!==true)throw Error('Original operational readiness not verified.');
  return Object.freeze({schema:1,kind:'windows-coordinator-migration-host-review',originalVersion:previous.version,candidateVersion:candidate.version,previousDigest:previous.digest,candidateDigest:candidate.digest,previousImage:images.previous,candidateImage:images.candidate,originalDatabaseVerified:true,operationalReady:true,executionAllowed:false,migrationAllowed:false,activationAllowed:false});
 });
}
async function main(){
 if(process.platform!=='win32'||process.argv.length!==4)throw Error('Exact Windows candidate version and support directory required.');
 const [version,supportDirectory]=process.argv.slice(2),loc=installedStartupLocations();
 const registration=await readRecord(join(loc.state,'runtime-registration.json'));
 const original=registration.record.project;
 if(!isAbsolute(original||'')||inspectWindowsPermanentRegistration(loc,original).mode!=='permanent')throw Error('Registered original project unavailable.');
 const native=createWindowsNativeHost({loc,toolProject:original,migrationReview:{version,supportDirectory}});
 const result=await observeMigrationHost({loc,original,version,native,async readiness(){
  const r=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(10000),redirect:'error'});
  if(!r.ok)return false;
  const j=await r.json();
  return j.ok===true&&j.database==='reachable'&&j.operationalReady===true&&j.businessTrafficAllowed===true&&j.buildVersion==='1.0.12';
 }});
 console.log(JSON.stringify(result));
}
import {pathToFileURL} from 'node:url';
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main();}catch(error){console.error('Migration host review blocked: '+error.message);process.exitCode=1;}
}
