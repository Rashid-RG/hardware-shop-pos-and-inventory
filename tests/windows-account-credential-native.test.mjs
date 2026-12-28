import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomSecret} from '../cloud/account-broker/google-identity.mjs';
import {createWindowsAccountCredentialStore} from '../scripts/windows-account-credentials.mjs';
// Exercise the ACL helper independently: no real credentials or business data
// exist in this synthetic directory, so native errors are safe to inspect.
test('native ACL setup protects both credential stores and refuses an unexpected access rule',{skip:process.platform!=='win32'},async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-credential-acl-')));
 const env={...process.env,LOCALAPPDATA:root};
 const project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const worker=join(project,'scripts','windows-cloud-credential-acl.ps1');
 const run=promisify(execFile),opts={env,windowsHide:true,timeout:30000,maxBuffer:16384};
 const acl=(mode,store)=>run(exe,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',worker,'-Mode',mode,'-Store',store],opts);
 try{
  const state=join(root,'RS Nextward','ARS Distributor');
  await mkdir(state,{recursive:true});
  for(const store of ['Account','Drive']){
   await acl('Create',store);
   await acl('Verify',store);
   await assert.rejects(acl('Create',store),/Credential directory already exists/);
   await acl('Verify',store);
  }
  // Introduce a deliberately forbidden SID on a synthetic directory.
  // Use the child environment rather than constructing a PowerShell path.
  const cmd="$ErrorActionPreference='Stop';$p=Join-Path $env:LOCALAPPDATA 'RS Nextward\\ARS Distributor\\account-credentials';$a=[IO.Directory]::GetAccessControl($p);$sid=[Security.Principal.SecurityIdentifier]::new('S-1-1-0');$r=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::Read,[Security.AccessControl.AccessControlType]::Allow);$a.AddAccessRule($r);[IO.Directory]::SetAccessControl($p,$a)";
  await run(exe,['-NoProfile','-NonInteractive','-Command',cmd],opts);
  await assert.rejects(acl('Verify','Account'),/Unexpected credential access rule/);
  await acl('Verify','Drive');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('real Windows DPAPI protects account records and rejects copied or replaced credentials',{skip:process.platform!=='win32'},async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-account-dpapi-')));
 const old=process.env.LOCALAPPDATA;
 try{
  process.env.LOCALAPPDATA=root;
  await mkdir(join(root,'RS Nextward','ARS Distributor'),{recursive:true});
  const project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
  const store=createWindowsAccountCredentialStore(project),id=randomUUID(),name='pending-'+id;
  const record={schema:1,kind:'pending',id,origin:'https://ars-fixture.example',deviceVerifier:randomSecret(),expiresAt:Math.floor(Date.now()/1000)+600};
  assert.equal(await store.write(name,record),true);
  assert.deepEqual(await store.read(name),record);
  assert.equal(await store.write(name,record),true);
  await assert.rejects(store.write(name,{...record,deviceVerifier:randomSecret()}),/unavailable/);
  const folder=join(root,'RS Nextward','ARS Distributor','account-credentials');
  const cipher=await readFile(join(folder,name+'.dpapi'));
  assert.equal(cipher.includes(Buffer.from(record.deviceVerifier)),false);
  const another='pending-'+randomUUID();
  // Copy only ciphertext with the same verified private descriptor. An
  // ordinary copy could acquire the runner's default Administrators owner
  // and fail the ACL check before exercising record-bound DPAPI entropy.
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const cmd="$ErrorActionPreference='Stop';$src=$env:ARS_FIXTURE_SOURCE;$dst=$env:ARS_FIXTURE_DESTINATION;$acl=[IO.File]::GetAccessControl($src);$bytes=[IO.File]::ReadAllBytes($src);$f=[IO.FileStream]::new($dst,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::FullControl,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl);try{$f.Write($bytes,0,$bytes.Length);$f.Flush($true)}finally{$f.Dispose()}";
  await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-Command',cmd],{windowsHide:true,timeout:30000,env:{...process.env,ARS_FIXTURE_SOURCE:join(folder,name+'.dpapi'),ARS_FIXTURE_DESTINATION:join(folder,another+'.dpapi')}});
  await assert.rejects(store.read(another),/unprotect/);
  assert.deepEqual(await store.read(name),record);
  const deviceId=randomUUID(),device={schema:1,kind:'device',id:deviceId,origin:record.origin,deviceVerifier:record.deviceVerifier,expiresAt:record.expiresAt,ownerId:'fixture-owner',email:'owner@example.com'};
  assert.equal(await store.write('device-'+deviceId,device),true);
  assert.deepEqual(await store.listDevices(),[device]);
  const mailId=randomUUID(),challengeId=randomUUID(),mail={schema:1,kind:'mailbootstrap',id:mailId,origin:'https://mail.example.com',ownerId:'fixture-owner',installationId:'fixture-installation',email:'owner@example.com',token:randomSecret()};
  const next={...mail,kind:'mailnext',id:challengeId,challengeId,token:randomSecret()};
  const bindingId=randomUUID(),binding={schema:1,kind:'mailbinding',id:bindingId,origin:mail.origin,ownerId:mail.ownerId,installationId:mail.installationId,email:mail.email,credentialId:challengeId,userId:'usr-fixture',userCreatedAt:'2026-12-01T00:00:00.000Z',database:'hardware_pos_ars',systemIdentifier:'123456789',databaseOid:'12345'};
  const notice={...mail,kind:'mailnotice',id:randomUUID(),token:randomSecret()};
  for(const r of [mail,next,notice]){
   const name=r.kind+'-'+r.id;
   assert.equal(await store.write(name,r),true);
   assert.deepEqual(await store.read(name),r);
   assert.equal((await readFile(join(folder,name+'.dpapi'))).includes(Buffer.from(r.token)),false);
   await assert.rejects(store.write(name,{...r,token:randomSecret()}),/unavailable/);
  }
  assert.equal(await store.write('mailbinding-'+bindingId,binding),true);
  assert.deepEqual(await store.read('mailbinding-'+bindingId),binding);
  await assert.rejects(store.write('mailbinding-'+bindingId,{...binding,credentialId:randomUUID()}),/unavailable/);
  assert.deepEqual(await store.listDevices(),[device]);
 }finally{
  if(old===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=old;
  await rm(root,{recursive:true,force:true});
 }
});
