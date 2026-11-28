#!/usr/bin/env node
// Release-side verifier. Prints a machine-readable allowlist; no private keys or installation.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {verifyOfflineBundle} from './smart-offline-bundle.mjs';
import {planLockedPackages} from './smart-npm-packages.mjs';
const [root,platform]=process.argv.slice(2);
if(!root||!['win32','linux'].includes(platform)||process.argv.length!==4)throw new Error('Usage: verify-offline-release-payload.mjs DIRECTORY win32|linux');
const publicKey=await readFile(new URL('../release-trust/release-signing-public.pem',import.meta.url));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
const packages=planLockedPackages(lock,{includeOptional:true,platform,arch:'x64'});
const output=[];
for(const [dir,kind] of [['offline-npm','npm-tarball'],['offline-postgres','postgres-image']]){
 const files=await verifyOfflineBundle({directory:join(root,dir),publicKey,platform,arch:'x64'});
 if(files.some(f=>f.kind!==kind))throw new Error('Incorrect offline bundle kind');
 const byName=new Map(files.map(f=>[f.name,f]));
 if(dir==='offline-npm'){
  if(files.length!==packages.length)throw new Error('Offline npm package count mismatch');
  for(const pkg of packages){
   const file=byName.get(pkg.sha512+'-package.tgz');
   if(!file)throw new Error('Missing locked package: '+pkg.label);
   const hash=createHash('sha512');
   for await(const chunk of createReadStream(file.file))hash.update(chunk);
   if(hash.digest('hex')!==pkg.sha512)throw new Error('Offline npm lockfile mismatch');
  }
 }else{
  const archive=byName.get('postgres-16-alpine.tar'),metadata=byName.get('postgres-image.json');
  if(files.length!==2||!archive||!metadata||metadata.size>16384)throw new Error('Invalid PostgreSQL inventory');
  const m=JSON.parse(await readFile(metadata.file,'utf8'));
  if(m.version!==1||m.tag!=='postgres:16-alpine'||m.platform!=='linux/amd64'||m.name!==archive.name||m.size!==archive.size||m.sha256!==archive.sha256||!/^sha256:[a-f0-9]{64}$/.test(m.imageId)||!/^sha256:[a-f0-9]{64}$/.test(m.manifestDigest))throw new Error('Invalid PostgreSQL metadata');
 }
 for(const file of files)output.push({path:dir+'/'+file.name,sha256:file.sha256});
 for(const name of ['offline-bundle.json','offline-bundle.sig']){
  const bytes=await readFile(join(root,dir,name));
  output.push({path:dir+'/'+name,sha256:createHash('sha256').update(bytes).digest('hex')});
 }
}
console.log(JSON.stringify(output));
