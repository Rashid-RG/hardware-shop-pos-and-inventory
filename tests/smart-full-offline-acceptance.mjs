// Rehearse the actual ARS dependency lockfile in disposable storage.
import { mkdtemp,copyFile,rm,realpath,readFile,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve,basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { prepareLockedPackages,seedNpmCache } from '../scripts/smart-npm-packages.mjs';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {buildOfflineManifest} from '../scripts/smart-offline-bundle.mjs';
import {verifiedOfflineNpmFiles} from '../scripts/verified-offline-npm.mjs';
const npmCli=process.env.npm_execpath;
if(!npmCli)throw new Error('Run via npm script');
const root=await realpath(await mkdtemp(join(tmpdir(),'ars-full-offline-')));
try {
 for(const name of ['package.json','package-lock.json'])await copyFile(resolve(name),join(root,name));
 const cacheDir=join(root,'npm-cache');
 const collected=await prepareLockedPackages({lockPath:join(root,'package-lock.json'),cacheDir:join(root,'tarballs'),includeOptional:true});
 const directory=join(root,'tarballs');
 await buildOfflineManifest({directory,platform:process.platform,arch:process.arch,entries:collected.map(file=>({name:basename(file),kind:'npm-tarball'}))});
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const expectedFingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
 await writeFile(join(directory,'offline-bundle.sig'),sign('sha256',await readFile(join(directory,'offline-bundle.json')),privateKey));
 const files=await verifiedOfflineNpmFiles({directory,publicKey:publicKey.export({type:'spki',format:'pem'}),expectedFingerprint,lockPath:join(root,'package-lock.json')});
 await seedNpmCache({files,npmCli,cacheDir});
 await rm(join(root,'tarballs'),{recursive:true,force:true});
 const run=spawnSync(process.execPath,[npmCli,'ci','--offline','--include=dev','--no-audit','--no-fund','--cache',cacheDir],{cwd:root,stdio:'inherit',timeout:300000,windowsHide:true});
 if(run.status!==0)throw new Error('Full locked dependency offline installation failed: '+(run.error?.message??run.status));
 console.log('Full signed test bundle verified and installed in npm offline mode');
}finally{await rm(root,{recursive:true,force:true});}
