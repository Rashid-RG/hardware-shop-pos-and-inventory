import {readFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifyOfflineBundle} from './smart-offline-bundle.mjs';
import {planLockedPackages} from './smart-npm-packages.mjs';
// Explicit test fingerprint is accepted only through this library; installer uses production default.
export async function verifiedOfflineNpmFiles({directory,publicKey,lockPath,expectedFingerprint,report=()=>{}}){
  const entries=await verifyOfflineBundle({directory,publicKey,expectedFingerprint});
  const packages=planLockedPackages(JSON.parse(await readFile(lockPath,'utf8')),{includeOptional:true});
  const byName=new Map(entries.map(entry=>[entry.name,entry]));
  if(entries.length!==packages.length||entries.some(entry=>entry.kind!=='npm-tarball'))throw new Error('Offline npm inventory does not match lockfile');
  const files=[];
  for(const [index,pkg] of packages.entries()){
   const entry=byName.get(pkg.sha512+'-package.tgz');
   if(!entry)throw new Error('Missing offline package: '+pkg.label);
   const hash=createHash('sha512');
   for await(const chunk of createReadStream(entry.file))hash.update(chunk);
   if(hash.digest('hex')!==pkg.sha512)throw new Error('Offline package lockfile integrity mismatch');
   files.push(entry.file);
   report({state:'cached',package:pkg.label,index:index+1,count:packages.length,received:entry.size,total:entry.size,speed:null,eta:null});
  }
  return files;
}
