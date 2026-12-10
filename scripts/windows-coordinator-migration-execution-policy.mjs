import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
// Source-controlled acceptance lock. Never infer acceptance from a caller,
// environment variable, local receipt or successful unit test.
export const migrationExecutionAccepted=false;
export function assertMigrationExecutionAccepted(){
 if(!migrationExecutionAccepted)throw Error('Signed Windows migration acceptance is not complete; live execution is disabled.');
}
export function validateMigrationExecutionConfirmation(confirmation,recoveryId){
 const recovering=recoveryId!==undefined;
 if(recovering&&(typeof recoveryId!=='string'||!/^[a-f0-9]{32}$/.test(recoveryId)))throw Error('Exact migration recovery identifier required.');
 if(confirmation!==(recovering?'RECOVER VERIFIED COORDINATOR MIGRATION':'INSTALL VERIFIED COORDINATOR MIGRATION'))throw Error('Explicit migration approval required.');
 return true;
}

// Dedicated acceptance branch; never a production authorization. The combined
// fingerprint binds the exact permanent registration and database record.
const acceptanceFingerprint='f4247412b67bdee7abe6114c8dec473dd3d6c1df73f3c1cf7915dc64562fbf88';
export function matchesScopedAcceptance(version,registrationDigest,databaseDigest){
 return version==='1.0.16'&&[registrationDigest,databaseDigest].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))&&createHash('sha256').update(registrationDigest+':'+databaseDigest).digest('hex')===acceptanceFingerprint;
}
export function assertScopedMigrationAcceptance({loc,toolProject,version}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32')throw Error('Scoped Windows acceptance installation required.');
 const actual=installedStartupLocations();
 if(['state','control','runtime'].some(k=>typeof loc[k]!=='string'||loc[k].toLowerCase()!==actual[k].toLowerCase()))throw Error('Scoped Windows acceptance paths differ.');
 const identity=inspectWindowsPermanentRegistration(actual,toolProject);
 const db=createHash('sha256').update(readFileSync(join(actual.control,'database-binding.json'))).digest('hex');
 if(!matchesScopedAcceptance(version,identity.registrationDigest,db))throw Error('Scoped Windows acceptance fingerprint differs.');
 return true;
}
