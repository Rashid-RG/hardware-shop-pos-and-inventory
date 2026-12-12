// One explicit acceptance transition only. Does not authorize production.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {readDesktopEvidence,parseDesktopEvidence} from './windows-desktop-session-checkpoint.mjs';
export const managedTestVersion='1.0.24';
export const managedTestPrevious=Object.freeze({version:'1.0.23',digest:'a1a3ca9dc672dbde9a3495a6d5992cf6d016ea752467408bf63a4823bcf1c27b'});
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

// Read the server hash only from the exact owner-verified v1.0.23 receipt.
// No caller-supplied executable hash or mutable release pointer is trusted.
export function readManagedTestPreviousReceipt(loc){
 const saved=readDesktopEvidence(join(loc.control,'installed-operational-release.json'));
 if(saved.digest!=='1f1169c577a56a3d3a803aefaeffae43d67e571856a20456e165ccd562343927')throw Error('Exact completed test receipt differs.');
 const r=parseDesktopEvidence(saved);
 const expectedProject=join(loc.state,'prepared-releases',managedTestPrevious.version);
 if(r.schema!==1||r.kind!=='installed-cold-restart-authorization'||r.id!=='2932383a2d6f4f6a90b19e28a61d4c13'||r.journal?.phase!=='completed'||r.activationAllowed!==false||r.protectedChildStopped!==true||r.writerReclaimed!==true||r.release?.project?.toLowerCase()!==expectedProject.toLowerCase()||r.release.version!==managedTestPrevious.version||r.release.digest!==managedTestPrevious.digest||!/^[a-f0-9]{64}$/.test(r.release.serverDigest))throw Error('Exact completed test selection differs.');
 return Object.freeze({...managedTestPrevious,serverDigest:r.release.serverDigest});
}
