// Installer entrypoint: prepare verified packages, then seed npm's isolated cache.
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { prepareLockedPackages, seedNpmCache } from './smart-npm-packages.mjs';
const npmCli=process.env.npm_execpath;
if(!npmCli) throw new Error('Run via npm run installer:prepare');
const root=process.cwd();
const cacheDir=resolve(root,'.installer-cache');
// Shared per-user tarball cache survives a new verified installation directory.
// npm's working cache remains isolated inside the selected installation.
const tarballCache=join(homedir(),'.rs-nextward','installer-cache-v1','tarballs');
const report=event=>process.stdout.write('ARS_DOWNLOAD '+JSON.stringify(event)+'\n');
try {
 const files=await prepareLockedPackages({lockPath:join(root,'package-lock.json'),cacheDir:tarballCache,includeOptional:true,persistent:true,onProgress:report});
 await seedNpmCache({files,npmCli,cacheDir:join(cacheDir,'npm'),onProgress:report});
 report({state:'ready',count:files.length});
} catch(error) {
 console.error('Verified package preparation failed: '+error.message);
 process.exitCode=1;
}
