import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareWindowsCloudRegistrationPair,classifyWindowsCloudRegistration} from '../scripts/windows-cloud-registration-pair.mjs';
import {switchDisposableWindowsCloudRegistration} from '../scripts/windows-cloud-registration-switch-rehearsal.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const raw=x=>Buffer.from(JSON.stringify(x)+'\n');
function fixture(){
 const project='C:/ARS-Application',runtime='C:/ARS-State/runtime',desktopSid='S-1-5-21-123';
 const installationRaw=raw({schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
 const bindingRaw=raw({schema:1,activationAllowed:false,database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'123456789',volume:'ars-windows-pilot_pilot_pgdata',port:5433,project:'ars-windows-pilot',context:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'});
 const registrationRaw=raw({schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:hash(bindingRaw),installationIdentityDigest:hash(installationRaw)});
 return {bindingRaw,registrationRaw,installationRaw,previousOid:'12345',candidateOid:'54321'};
}
test('registration pair changes only database OID and corresponding digest',()=>{
 const f=fixture(),pair=prepareWindowsCloudRegistrationPair(f);
 assert.deepEqual(JSON.parse(pair.candidate.binding),{...JSON.parse(f.bindingRaw),databaseOid:f.candidateOid});
 assert.deepEqual(JSON.parse(pair.candidate.registration),{...JSON.parse(f.registrationRaw),databaseBindingDigest:hash(pair.candidate.binding)});
 assert.equal(classifyWindowsCloudRegistration({...f,pair}),'previous');
 assert.equal(classifyWindowsCloudRegistration({...f,pair,bindingRaw:pair.candidate.binding}),'between');
 assert.equal(classifyWindowsCloudRegistration({...f,pair,bindingRaw:pair.candidate.binding,registrationRaw:pair.candidate.registration}),'candidate');
 assert.throws(()=>classifyWindowsCloudRegistration({...f,pair,registrationRaw:pair.candidate.registration}));
 assert.throws(()=>prepareWindowsCloudRegistrationPair({...f,candidateOid:f.previousOid}));
 assert.throws(()=>prepareWindowsCloudRegistrationPair({...f,bindingRaw:raw({...JSON.parse(f.bindingRaw),port:9999})}));
 assert.throws(()=>classifyWindowsCloudRegistration({...f,pair,installationRaw:raw({changed:true})}));
});
test('disposable registration switch resumes exact intermediate state and restores original bytes',{skip:process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'},async()=>{
 const f=fixture(),pair=prepareWindowsCloudRegistrationPair(f),directory=await mkdtemp(join(tmpdir(),'ars-registration-ci-'));
 try{
  await mkdir(join(directory,'desktop-control'));
  const binding=join(directory,'desktop-control','database-binding.json'),registration=join(directory,'runtime-registration.json');
  await writeFile(binding,f.bindingRaw);await writeFile(registration,f.registrationRaw);await writeFile(join(directory,'installation-identity.json'),f.installationRaw);
  const args={directory,pair,signal:new AbortController().signal,assertProtected:async()=>true};
  await assert.rejects(switchDisposableWindowsCloudRegistration({...args,direction:'candidate',assertProtected:async()=>false}));
  assert.deepEqual(await readFile(binding),f.bindingRaw);
  await writeFile(binding,pair.candidate.binding);
  assert.equal((await switchDisposableWindowsCloudRegistration({...args,direction:'previous'})).selection,'previous');
  assert.deepEqual(await readFile(binding),f.bindingRaw);assert.deepEqual(await readFile(registration),f.registrationRaw);
  assert.equal((await switchDisposableWindowsCloudRegistration({...args,direction:'candidate'})).selection,'candidate');
  assert.deepEqual(await readFile(binding),pair.candidate.binding);assert.deepEqual(await readFile(registration),pair.candidate.registration);
  assert.equal((await switchDisposableWindowsCloudRegistration({...args,direction:'previous'})).selection,'previous');
  assert.deepEqual(await readFile(binding),f.bindingRaw);assert.deepEqual(await readFile(registration),f.registrationRaw);
 }finally{await rm(directory,{recursive:true,force:true});}
});
