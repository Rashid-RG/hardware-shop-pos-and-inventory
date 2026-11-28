// Rehearse the actual ARS dependency lockfile in disposable storage.
import { mkdtemp,copyFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { prepareLockedPackages,seedNpmCache } from '../scripts/smart-npm-packages.mjs';
const npmCli=process.env.npm_execpath;
if(!npmCli)throw new Error('Run via npm script');
const root=await mkdtemp(join(tmpdir(),'ars-full-offline-'));
try {
 for(const name of ['package.json','package-lock.json'])await copyFile(resolve(name),join(root,name));
 const cacheDir=join(root,'npm-cache');
 const files=await prepareLockedPackages({lockPath:join(root,'package-lock.json'),cacheDir:join(root,'tarballs'),includeOptional:true});
 await seedNpmCache({files,npmCli,cacheDir});
 await rm(join(root,'tarballs'),{recursive:true,force:true});
 const run=spawnSync(process.execPath,[npmCli,'ci','--offline','--include=dev','--no-audit','--no-fund','--cache',cacheDir],{cwd:root,stdio:'inherit',timeout:300000,windowsHide:true});
 if(run.status!==0)throw new Error('Full locked dependency offline installation failed: '+(run.error?.message??run.status));
 console.log('Full locked application dependencies installed in npm offline mode');
}finally{await rm(root,{recursive:true,force:true});}
