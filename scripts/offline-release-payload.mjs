import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {verifyOfflineBundle} from './smart-offline-bundle.mjs';
import {planLockedPackages} from './smart-npm-packages.mjs';
// Shared release verification; CLI retains the pinned production key.
export async function verifyOfflineReleasePayload({root,platform,publicKey,lock,expectedFingerprint}){
 if(!['win32','linux'].includes(platform))throw new Error('Unsupported release platform');
const packages=planLockedPackages(lock,{includeOptional:true,platform,arch:'x64'});
const output=[];
for(const [dir,kind] of [['offline-npm','npm-tarball'],['offline-postgres','postgres-image']]){
 const files=await verifyOfflineBundle({directory:join(root,dir),publicKey,platform,arch:'x64',expectedFingerprint});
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
  if(m.version!==1||m.platform!=='linux/amd64'||m.name!==archive.name||m.size!==archive.size||m.sha256!==archive.sha256||!/^sha256:[a-f0-9]{64}$/.test(m.imageId)||!/^sha256:[a-f0-9]{64}$/.test(m.manifestDigest))throw new Error('Invalid PostgreSQL metadata');
  const expectedTag=platform==='win32'?'rs-nextward/ars-postgres:16-'+m.imageId.slice(7):'postgres:16-alpine';
  if(m.tag!==expectedTag)throw new Error('Invalid PostgreSQL image tag for release platform');
 }
 for(const file of files)output.push({path:dir+'/'+file.name,sha256:file.sha256});
 for(const name of ['offline-bundle.json','offline-bundle.sig']){
  const bytes=await readFile(join(root,dir,name));
  output.push({path:dir+'/'+name,sha256:createHash('sha256').update(bytes).digest('hex')});
 }
}
 return output;
}
