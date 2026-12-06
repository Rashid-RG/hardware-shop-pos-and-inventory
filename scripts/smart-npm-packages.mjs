// Prepare verified npm tarballs for installation without modifying the lockfile.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { downloadVerified } from './smart-download-manager.mjs';

export function planLockedPackages(lock,{includeOptional=false,platform=process.platform,arch=process.arch}={}) {
 if (lock.lockfileVersion !== 3 || !lock.packages) throw new Error('Unsupported package lock');
 const unique=new Map();
 for (const [path,entry] of Object.entries(lock.packages)) {
  if (!path || entry.link || (entry.optional && !includeOptional)) continue;
  const matches=(rules,value)=>!rules?.length || (!rules.includes('!'+value) && (rules.every(rule=>rule.startsWith('!')) || rules.includes(value) || rules.includes('any')));
  if (!matches(entry.os,platform) || !matches(entry.cpu,arch)) continue;
  const url=new URL(entry.resolved);
  if(url.origin!=='https://registry.npmjs.org' || url.username || url.password) throw new Error('Unapproved npm package origin');
  if(!/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity??'')) throw new Error('Missing SHA-512 integrity: '+path);
  const sha512=Buffer.from(entry.integrity.slice(7),'base64').toString('hex');
  unique.set(sha512,{url:url.href,sha512,name:'package.tgz',label:path.slice(path.lastIndexOf('node_modules/')+13)});
 }
 return [...unique.values()];
}
export async function prepareLockedPackages({lockPath,cacheDir,onProgress=()=>{},download=downloadVerified,includeOptional=false,persistent=false}) {
 const packages=planLockedPackages(JSON.parse(await readFile(lockPath,'utf8')),{includeOptional});
 const files=[];
 for(const [index,pkg] of packages.entries()){
  files.push(await download({...pkg,cacheDir,persistent,onProgress:event=>onProgress({...event,package:pkg.label,index:index+1,count:packages.length})}));
 }
 return files;
}

/** Import verified tarballs through npm's supported cache interface, never by editing its internal layout. */
export async function seedNpmCache({files,npmCli,cacheDir,onProgress=()=>{},run=runNpmCacheAdd}) {
 if (!npmCli || !cacheDir) throw new Error('Explicit npm CLI and cache directory required');
 for (const [index,file] of files.entries()) {
  await run({file:resolve(file),npmCli:resolve(npmCli),cacheDir:resolve(cacheDir)});
  onProgress({state:'cache-imported',index:index+1,count:files.length});
 }
}
function runNpmCacheAdd({file,npmCli,cacheDir}) {
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[npmCli,'cache','add',file,'--cache',cacheDir,'--offline','--ignore-scripts','--no-audit','--no-fund'],{shell:false,stdio:['ignore','ignore','ignore'],windowsHide:true});
  child.once('error',reject);
  child.once('close',(code)=>code===0?resolve():reject(new Error('npm cache import failed: '+code)));
 });
}
