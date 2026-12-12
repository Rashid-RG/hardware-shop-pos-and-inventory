// One explicit acceptance transition only. Does not authorize production.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
export const managedTestVersion='1.0.21';
export const managedTestPrevious=Object.freeze({version:'1.0.19',digest:'8c1e99c74e6748b79f2b3dfbca250405fbe3a9a692f543a805dde7f81e83cdc2',serverDigest:'74d3772a9a0da7dbede5dfb6fb1efddccdef8e86c37f2fe163e7b9b21fabcb07'});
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
