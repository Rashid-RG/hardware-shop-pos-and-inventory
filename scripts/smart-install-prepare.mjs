// Installer entrypoint: prepare verified packages, then seed npm's isolated cache.
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifyOfflineBundle } from './smart-offline-bundle.mjs';
import { prepareLockedPackages, seedNpmCache, planLockedPackages } from './smart-npm-packages.mjs';
const npmCli=process.env.npm_execpath;
if(!npmCli) throw new Error('Run via npm run installer:prepare');
const root=process.cwd();
const cacheDir=resolve(root,'.installer-cache');
// Shared per-user tarball cache survives a new verified installation directory.
// npm's working cache remains isolated inside the selected installation.
const tarballCache=join(homedir(),'.rs-nextward','installer-cache-v1','tarballs');
const report=event=>process.stdout.write('ARS_DOWNLOAD '+JSON.stringify(event)+'\n');
try {
 const directory=join(root,'installer-runtime','offline-npm');
 const info=await lstat(directory).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 let files;
 if(info){
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid offline npm directory');
  const publicKey=await readFile(join(root,'release-trust','release-signing-public.pem'));
  const entries=await verifyOfflineBundle({directory,publicKey});
  const packages=planLockedPackages(JSON.parse(await readFile(join(root,'package-lock.json'),'utf8')),{includeOptional:true});
  const byName=new Map(entries.map(entry=>[entry.name,entry]));
  if(entries.length!==packages.length||entries.some(entry=>entry.kind!=='npm-tarball'))throw new Error('Offline npm inventory does not match lockfile');
  files=[];
  for(const [index,pkg] of packages.entries()){
   const entry=byName.get(pkg.sha512+'-package.tgz');
   if(!entry)throw new Error('Missing offline package: '+pkg.label);
   const hash=createHash('sha512');
   for await(const chunk of createReadStream(entry.file))hash.update(chunk);
   if(hash.digest('hex')!==pkg.sha512)throw new Error('Offline package lockfile integrity mismatch');
   files.push(entry.file);
   report({state:'cached',package:pkg.label,index:index+1,count:packages.length,received:entry.size,total:entry.size,speed:null,eta:null});
  }
 }else files=await prepareLockedPackages({lockPath:join(root,'package-lock.json'),cacheDir:tarballCache,includeOptional:true,persistent:true,onProgress:report});
 await seedNpmCache({files,npmCli,cacheDir:join(cacheDir,'npm'),onProgress:report});
 report({state:'ready',count:files.length});
} catch(error) {
 console.error('Verified package preparation failed: '+error.message);
 process.exitCode=1;
}
