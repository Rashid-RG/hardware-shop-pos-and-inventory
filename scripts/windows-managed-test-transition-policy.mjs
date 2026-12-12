// One explicit acceptance transition only. Does not authorize production.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
export const managedTestVersion='1.0.22';
export const managedTestPrevious=Object.freeze({version:'1.0.21',digest:'efbdcf9f3374dbfc5d36a0c0841e55ba71f4b77fa85b1b631bb7f27a3fa799a7'});
const hash=b=>createHash('sha256').update(b).digest('hex');
export function matchesManagedTest(version,registration,database){
 return version===managedTestVersion&&[registration,database].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))&&hash(registration+':'+database)==='f4247412b67bdee7abe6114c8dec473dd3d6c1df73f3c1cf7915dc64562fbf88';
}
export function assertManagedTest({loc,toolProject,version}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32')throw Error('Scoped managed Windows test required.');
 const actual=installedStartupLocations();
 if(['state','control','runtime'].some(k=>typeof loc[k]!=='string'||loc[k].toLowerCase()!==actual[k].toLowerCase()))throw Error('Scoped managed paths differ.');
 const r=inspectWindowsPermanentRegistration(actual,toolProject);
 const db=hash(readFileSync(join(actual.control,'database-binding.json')));
 if(!matchesManagedTest(version,r.registrationDigest,db))throw Error('Scoped managed test identity differs.');
 return true;
}

// Read the server hash only from the exact owner-verified v1.0.21 receipt.
// No caller-supplied executable hash or mutable release pointer is trusted.
export function readManagedTestPreviousReceipt(loc){
 const saved=readDesktopEvidence(join(loc.control,'installed-operational-release.json'));
 if(saved.digest!=='05c498f795eaa1199943f875913d70a6cdc30a6fef4558025aaa610aef05b23e')throw Error('Exact completed test receipt differs.');
 const r=parseDesktopEvidence(saved);
 const expectedProject=join(loc.state,'prepared-releases',managedTestPrevious.version);
 if(r.schema!==1||r.kind!=='installed-cold-restart-authorization'||r.id!=='7a87c3726e4747e5be3c6574eddbc996'||r.journal?.phase!=='completed'||r.activationAllowed!==false||r.protectedChildStopped!==true||r.writerReclaimed!==true||r.release?.project?.toLowerCase()!==expectedProject.toLowerCase()||r.release.version!==managedTestPrevious.version||r.release.digest!==managedTestPrevious.digest||!/^[a-f0-9]{64}$/.test(r.release.serverDigest))throw Error('Exact completed test selection differs.');
 return Object.freeze({...managedTestPrevious,serverDigest:r.release.serverDigest});
}
