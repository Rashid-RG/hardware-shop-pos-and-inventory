// Prepare and verify the exact registration pair for a database OID change.
// The old cluster, volume, endpoint, installation and runtime remain unchanged.
// This module does not modify installed files or grant activation.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const oid=x=>typeof x==='string'&&/^[1-9][0-9]{0,9}$/.test(x)&&BigInt(x)<=4294967295n;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function parse(raw){
 if(!Buffer.isBuffer(raw)||raw.length<1||raw.length>65536)throw Error('Invalid registration bytes.');
 const value=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid registration record.');
 return value;
}
const encode=value=>Buffer.from(JSON.stringify(value)+'\n','utf8');
export function prepareWindowsCloudRegistrationPair({bindingRaw,registrationRaw,installationRaw,previousOid,candidateOid}={}){
 if(!oid(previousOid)||!oid(candidateOid)||previousOid===candidateOid)throw Error('Distinct PostgreSQL identities required.');
 const binding=parse(bindingRaw),registration=parse(registrationRaw),installation=parse(installationRaw);
 validateInstalledDatabaseBinding('win32',binding);
 if(binding.databaseOid!==previousOid||!/^npipe:\/\/\/\/\.\/pipe\/(docker_engine|dockerDesktopLinuxEngine)$/.test(binding.endpoint))throw Error('Registered original database mismatch.');
 if(registration.schema!==1||!['windows-fresh-runtime-registration','windows-migrated-runtime-registration'].includes(registration.kind)||registration.activationAllowed!==false||registration.originalConfigurationRetained!==true||registration.databaseBindingDigest!==hash(bindingRaw)||registration.installationIdentityDigest!==hash(installationRaw)||typeof registration.project!=='string'||typeof registration.runtime!=='string'||typeof registration.desktopSid!=='string'||!/^S-1-\d+(?:-\d+)+$/.test(registration.desktopSid)||installation.schema!==1||installation.kind!=='windows-installation-identity-observation'||typeof installation.installation!=='string'||installation.installation.toLowerCase()!==registration.project.toLowerCase()||installation.desktopSid!==registration.desktopSid||installation.runtimeExcluded!==true||installation.applicationRemovalAllowed!==false||installation.databaseDeletionAllowed!==false)throw Error('Original permanent registration mismatch.');
 const candidateBinding=encode({...binding,databaseOid:candidateOid});
 const candidateRegistration=encode({...registration,databaseBindingDigest:hash(candidateBinding)});
 const previous={binding:Buffer.from(bindingRaw),registration:Buffer.from(registrationRaw)};
 const candidate={binding:candidateBinding,registration:candidateRegistration};
 return {previous,candidate,installationDigest:hash(installationRaw),previousOid,candidateOid,operationalRecoveryAuthorized:false};
}
export function classifyWindowsCloudRegistration({bindingRaw,registrationRaw,installationRaw,pair}={}){
 if(pair?.operationalRecoveryAuthorized!==false||!hex(pair.installationDigest)||hash(installationRaw)!==pair.installationDigest)throw Error('Installation identity changed.');
 const expected=prepareWindowsCloudRegistrationPair({bindingRaw:pair.previous.binding,registrationRaw:pair.previous.registration,installationRaw,previousOid:pair.previousOid,candidateOid:pair.candidateOid});
 if(!isDeepStrictEqual(expected,pair))throw Error('Registration pair changed.');
 const matches=(raw,key)=>Buffer.isBuffer(raw)&&raw.equals(pair.previous[key])?'previous':Buffer.isBuffer(raw)&&raw.equals(pair.candidate[key])?'candidate':null;
 const b=matches(bindingRaw,'binding'),r=matches(registrationRaw,'registration');
 if(!b||!r)throw Error('Unexpected registration bytes.');
 if(b===r)return b;
 if(b==='candidate'&&r==='previous')return 'between';
 throw Error('Unexpected registration replacement order.');
}
