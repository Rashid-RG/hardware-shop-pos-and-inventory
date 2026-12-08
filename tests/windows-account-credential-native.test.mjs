import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,copyFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {randomSecret} from '../cloud/account-broker/google-identity.mjs';
import {createWindowsAccountCredentialStore} from '../scripts/windows-account-credentials.mjs';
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
