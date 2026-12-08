import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,copyFile,rm,realpath} from 'node:fs/promises';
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
  const cmd="$p=Join-Path $env:LOCALAPPDATA 'RS Nextward\\ARS Distributor\\account-credentials';$a=Get-Acl -LiteralPath $p;$sid=[Security.Principal.SecurityIdentifier]::new('S-1-1-0');$r=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::Read,[Security.AccessControl.AccessControlType]::Allow);$a.AddAccessRule($r);Set-Acl -LiteralPath $p -AclObject $a";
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
  await copyFile(join(folder,name+'.dpapi'),join(folder,another+'.dpapi'));
  await assert.rejects(store.read(another),/unavailable/);
  assert.deepEqual(await store.read(name),record);
 }finally{
  if(old===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=old;
  await rm(root,{recursive:true,force:true});
 }
});
