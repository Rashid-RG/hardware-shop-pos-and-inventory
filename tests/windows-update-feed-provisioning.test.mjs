import {configureOfficialWindowsDiscovery} from '../scripts/official-windows-update-channel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,writeFile,readFile,rm,realpath,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {provisionWindowsUpdateFeed,provisionWindowsPublishedBaseline} from '../scripts/provision-windows-update-feed.mjs';
test('provisioning requires exact approved publication and never overwrites another feed',async()=>{
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-provision-')));
 const version='1.1.0',commit='a'.repeat(40),confirmation='PROVISION VERIFIED WINDOWS FEED';
 let calls=0;
 const verifyPublication=async()=>{calls++;return {version,commit,signaturesVerified:true,archivesVerified:true,statusVerified:true};};
 const args={state,version,commit,confirmation,verifyPublication};
 try{
  await copyFile(new URL('../release-trust/release-signing-public.pem',import.meta.url),join(state,'release-signing-public.pem'));
  await assert.rejects(()=>provisionWindowsUpdateFeed({...args,confirmation:''}),/owner-approved/);
  await assert.rejects(()=>provisionWindowsUpdateFeed({...args,verifyPublication:async()=>({version,commit})}),/incomplete/);
  await assert.rejects(()=>readFile(join(state,'release-feed-url.txt')),/ENOENT/);
  assert.equal((await provisionWindowsUpdateFeed(args)).activationAllowed,false);
  assert.equal((await readFile(join(state,'release-feed-url.txt'),'utf8')).trim(),'https://ars-distributors-updates.onrender.com/windows/');
  await provisionWindowsUpdateFeed(args);
  await writeFile(join(state,'release-feed-url.txt'),'https://other.invalid/windows/');
  await assert.rejects(()=>provisionWindowsUpdateFeed(args),/differs/);
  assert.equal(calls,2);
  assert.equal(await readFile(join(state,'release-feed-url.txt'),'utf8'),'https://other.invalid/windows/');
 }finally{await rm(state,{recursive:true,force:true});}
});

test('Windows-only provisioning requires explicit scope and verified Windows publication',async()=>{
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-provision-windows-')));
 const version='1.0.3',commit='b'.repeat(40),confirmation='PROVISION VERIFIED WINDOWS FEED';
 const receipt={version,commit,signaturesVerified:true,archivesVerified:true,statusVerified:true};
 try{
  await copyFile(new URL('../release-trust/release-signing-public.pem',import.meta.url),join(state,'release-signing-public.pem'));
  const args={state,version,commit,confirmation,windowsOnly:true};
  await assert.rejects(()=>provisionWindowsUpdateFeed({...args,verifyPublication:async()=>({...receipt,platforms:['linux-mint']})}),/incomplete/);
  await assert.rejects(()=>readFile(join(state,'release-feed-url.txt')),/ENOENT/);
  const result=await provisionWindowsUpdateFeed({...args,verifyPublication:async(base,v,key,c,scope)=>{
   assert.deepEqual(scope,{windowsOnly:true});
   return {...receipt,platforms:['windows']};
  }});
  assert.equal(result.activationAllowed,false);
 }finally{await rm(state,{recursive:true,force:true});}
});

test('connecting to a previously published baseline verifies the exact archive and never authorizes a downgrade',async()=>{
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-provision-baseline-')));
 const version='1.0.5',commit='c'.repeat(40);
 const status={product:'ARS Distributors',channel:'production',status:'published',version,commit,platforms:['windows']};
 const args={state,installedVersion:'1.0.6',confirmation:'CONNECT VERIFIED EXISTING WINDOWS FEED',readStatus:async()=>status};
 let verified=0;
 const verifyPublication=async(base,v,key,c,scope)=>{
  assert.equal(v,version);assert.equal(c,commit);assert.deepEqual(scope,{windowsOnly:true});verified++;
  return {version,commit,platforms:['windows'],signaturesVerified:true,archivesVerified:true,statusVerified:true};
 };
 try{
  await copyFile(new URL('../release-trust/release-signing-public.pem',import.meta.url),join(state,'release-signing-public.pem'));
  await assert.rejects(()=>provisionWindowsPublishedBaseline({...args,confirmation:'',verifyPublication}),/approval/);
  await assert.rejects(()=>provisionWindowsPublishedBaseline({...args,readStatus:async()=>({...status,version:'1.0.7'}),verifyPublication}),/Newer publication/);
  await assert.rejects(()=>provisionWindowsPublishedBaseline({...args,readStatus:async()=>({...status,channel:'test'}),verifyPublication}),/identity/);
  await assert.rejects(()=>provisionWindowsPublishedBaseline({...args,verifyPublication:async()=>({version,commit})}),/incomplete/);
  await assert.rejects(()=>readFile(join(state,'release-feed-url.txt')),/ENOENT/);
  const result=await provisionWindowsPublishedBaseline({...args,verifyPublication});
  assert.deepEqual(result,{configured:true,version,commit,activationAllowed:false});
  assert.equal(verified,1);
  assert.equal((await readFile(join(state,'release-feed-url.txt'),'utf8')).trim(),'https://ars-distributors-updates.onrender.com/windows/');
 }finally{await rm(state,{recursive:true,force:true});}
});

test('official discovery registers offline with only the pinned key and grants no release approval',async()=>{
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-discovery-')));
 try{
  await assert.rejects(()=>configureOfficialWindowsDiscovery(state),/ENOENT/);
  await copyFile(new URL('../release-trust/release-signing-public.pem',import.meta.url),join(state,'release-signing-public.pem'));
  const result=await configureOfficialWindowsDiscovery(state);
  assert.deepEqual(result,{configured:true,discoveryOnly:true,publicationVerified:false,archivesVerified:false,activationAllowed:false});
  assert.equal((await readFile(join(state,'release-feed-url.txt'),'utf8')).trim(),'https://ars-distributors-updates.onrender.com/windows/');
  assert.deepEqual(await configureOfficialWindowsDiscovery(state),result);
  await writeFile(join(state,'release-feed-url.txt'),'https://other.invalid/windows/');
  await assert.rejects(()=>configureOfficialWindowsDiscovery(state),/differs/);
  assert.equal(await readFile(join(state,'release-feed-url.txt'),'utf8'),'https://other.invalid/windows/');
  await writeFile(join(state,'release-signing-public.pem'),'invalid');
  await assert.rejects(()=>configureOfficialWindowsDiscovery(state));
 }finally{await rm(state,{recursive:true,force:true});}
});

test('official discovery refuses a linked state alias and retains the real directory unchanged',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-channel-alias-')));
 try{
  const state=join(root,'state'),alias=join(root,'alias');
  await mkdir(state);
  await copyFile(new URL('../release-trust/release-signing-public.pem',import.meta.url),join(state,'release-signing-public.pem'));
  await symlink(state,alias,process.platform==='win32'?'junction':'dir');
  await assert.rejects(()=>configureOfficialWindowsDiscovery(alias),/Invalid installed state directory/);
  await assert.rejects(()=>readFile(join(state,'release-feed-url.txt')),/ENOENT/);
  await assert.rejects(()=>provisionWindowsUpdateFeed({state:alias,version:'1.0.10',commit:'a'.repeat(40),confirmation:'PROVISION VERIFIED WINDOWS FEED',verifyPublication:async()=>{throw Error('Must not access publication');}}),/Invalid installed state directory/);
  await assert.rejects(()=>readFile(join(state,'release-feed-url.txt')),/ENOENT/);
 }finally{await rm(root,{recursive:true,force:true});}
});
