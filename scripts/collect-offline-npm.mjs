// Release operator only: collect exact locked npm packages for a target platform.
// Output is unsigned until reviewed and signed on the owner-controlled computer.
import {mkdir,readFile,lstat,readdir} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
import {planLockedPackages} from './smart-npm-packages.mjs';
import {downloadVerified} from './smart-download-manager.mjs';
import {buildOfflineManifest} from './smart-offline-bundle.mjs';
const [target,platform]=process.argv.slice(2);
if(process.argv.length!==4||!target||!['win32','linux'].includes(platform))throw new Error('Usage: node scripts/collect-offline-npm.mjs OUTPUT win32|linux');
const directory=resolve(target);
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
const packages=planLockedPackages(lock,{includeOptional:true,platform,arch:'x64'});
if(!packages.length||packages.length>2000)throw new Error('Invalid package count');
await mkdir(directory,{mode:0o700});
const entries=[];
for(const [index,pkg] of packages.entries()){
 const file=await downloadVerified({...pkg,cacheDir:directory,persistent:true,onProgress:event=>process.stdout.write('ARS_DOWNLOAD '+JSON.stringify({...event,package:pkg.label,index:index+1,count:packages.length})+'\n')});
 if(basename(file)!==pkg.sha512+'-package.tgz'||!(await lstat(file)).isFile())throw new Error('Unexpected collected package');
 entries.push({name:basename(file),kind:'npm-tarball'});
}
const names=new Set(entries.map(e=>e.name));
if((await readdir(directory)).some(name=>!names.has(name)))throw new Error('Unexpected files in offline collection; do not sign');
await buildOfflineManifest({directory,platform,arch:'x64',entries});
console.log('Collected '+entries.length+' locked packages for '+platform+' x64. Review and sign the manifest locally; no private key is required for collection.');
