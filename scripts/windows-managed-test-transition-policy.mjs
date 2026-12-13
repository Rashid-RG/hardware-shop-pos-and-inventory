// One explicit acceptance transition only. Does not authorize production.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
export const managedTestVersion='1.0.25';
export const managedTestPrevious=Object.freeze({version:'1.0.24',digest:'c828c07d713dfe76e4bde8f115ede0b13100cf607560ea33d4c2e2258149a8af'});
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

// Read the server hash only from the exact owner-verified v1.0.24 receipt.
// No caller-supplied executable hash or mutable release pointer is trusted.
export function readManagedTestPreviousReceipt(loc){
 const saved=readDesktopEvidence(join(loc.control,'installed-operational-release.json'));
 if(saved.digest!=='1104285327dd9f7501336afe8eab9f0cfcd61883f390828ca07382b3c1ad5707')throw Error('Exact completed test receipt differs.');
 const r=parseDesktopEvidence(saved);
 const expectedProject=join(loc.state,'prepared-releases',managedTestPrevious.version);
 if(r.schema!==1||r.kind!=='installed-cold-restart-authorization'||!/^[a-f0-9]{32}$/.test(r.id)||r.journal?.phase!=='completed'||r.activationAllowed!==false||r.protectedChildStopped!==true||r.writerReclaimed!==true||r.release?.project?.toLowerCase()!==expectedProject.toLowerCase()||r.release.version!==managedTestPrevious.version||r.release.digest!==managedTestPrevious.digest||r.release.serverDigest!=='d78feaffd3588f79138982e2e6fd7ff7c1008e2ea63538d13e602de36663e00a')throw Error('Exact completed test selection differs.');
 return Object.freeze({...managedTestPrevious,serverDigest:r.release.serverDigest});
}
