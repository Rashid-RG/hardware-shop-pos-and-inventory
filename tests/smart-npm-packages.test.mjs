import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { planLockedPackages,prepareLockedPackages,seedNpmCache } from '../scripts/smart-npm-packages.mjs';
const integrity='sha512-'+createHash('sha512').update('fixture').digest('base64');
const entry={resolved:'https://registry.npmjs.org/demo/-/demo-1.0.0.tgz',integrity};
const lock={lockfileVersion:3,packages:{'':{},'node_modules/demo':entry,'node_modules/other/node_modules/demo':entry,'node_modules/optional':{optional:true}}};
test('deduplicates locked packages and skips optional entries',()=>{
 const plan=planLockedPackages(lock);
 assert.equal(plan.length,1);
 assert.equal(plan[0].sha512.length,128);
 assert.equal(plan[0].label,'demo');
});
test('rejects unknown registry and invalid integrity',()=>{
 for(const change of [{resolved:'https://example.invalid/demo.tgz'},{integrity:'sha512-invalid'}]){
  assert.throws(()=>planLockedPackages({lockfileVersion:3,packages:{'node_modules/demo':{...entry,...change}}}));
 }
});
test('passes exact package metadata to verified downloader and reports progress',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-npm-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const lockPath=join(root,'package-lock.json');
 await writeFile(lockPath,JSON.stringify(lock));
 const events=[];
 const files=await prepareLockedPackages({lockPath,cacheDir:root,onProgress:e=>events.push(e),download:async opts=>{
  assert.equal(opts.sha512,Buffer.from(integrity.slice(7),'base64').toString('hex'));
  opts.onProgress({state:'verified',received:7,total:7});
  return join(root,'fixture.tgz');
 }});
 assert.equal(files.length,1);
 assert.deepEqual(events,[{state:'verified',received:7,total:7,package:'demo',index:1,count:1}]);
});
test('cache imports use explicit paths and propagate failure',async()=>{
 const seen=[],events=[];
 await seedNpmCache({files:['fixture.tgz'],npmCli:'npm-cli.js',cacheDir:'cache',run:async p=>seen.push(p),onProgress:e=>events.push(e)});
 assert.deepEqual(seen,[{file:resolve('fixture.tgz'),npmCli:resolve('npm-cli.js'),cacheDir:resolve('cache')}]);
 assert.deepEqual(events,[{state:'cache-imported',index:1,count:1}]);
 await assert.rejects(seedNpmCache({files:['fixture.tgz'],npmCli:'npm-cli.js',cacheDir:'cache',run:async()=>{throw Error('failed');}}),/failed/);
});
