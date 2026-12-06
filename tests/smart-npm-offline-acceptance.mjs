// Real npm cache acceptance rehearsal using a disposable local package and project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { seedNpmCache } from '../scripts/smart-npm-packages.mjs';
test('verified tarball cache supports real offline npm ci',async t=>{
 const npmCli=process.env.ARS_TEST_NPM_CLI || process.env.npm_execpath;
 assert.ok(npmCli,'Explicit npm CLI required for acceptance rehearsal');
 const root=await mkdtemp(join(tmpdir(),'ars-npm-offline-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const pkg=join(root,'pkg'),project=join(root,'project'),cacheDir=join(root,'cache');
 await mkdir(pkg);await mkdir(project);
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'ars-offline-fixture',version:'1.0.0',main:'index.js'}));
 await writeFile(join(pkg,'index.js'),'module.exports = 42;\n');
 function npm(args,cwd){
  const r=spawnSync(process.execPath,[npmCli,...args],{cwd,encoding:'utf8',timeout:60000,windowsHide:true});
  assert.equal(r.status,0,r.stderr||String(r.error));return r.stdout;
 }
 npm(['pack','--ignore-scripts','--offline','--cache',cacheDir],pkg);
 const file=join(pkg,'ars-offline-fixture-1.0.0.tgz');
 const integrity='sha512-'+createHash('sha512').update(await readFile(file)).digest('base64');
 await seedNpmCache({files:[file],npmCli,cacheDir});
 const manifest={name:'ars-offline-rehearsal',version:'1.0.0',dependencies:{'ars-offline-fixture':'1.0.0'}};
 await writeFile(join(project,'package.json'),JSON.stringify(manifest));
 await writeFile(join(project,'package-lock.json'),JSON.stringify({name:manifest.name,version:manifest.version,lockfileVersion:3,requires:true,packages:{'':manifest,'node_modules/ars-offline-fixture':{version:'1.0.0',resolved:'https://registry.npmjs.org/ars-offline-fixture/-/ars-offline-fixture-1.0.0.tgz',integrity}}}));
 await rm(file);
 npm(['ci','--offline','--ignore-scripts','--no-audit','--no-fund','--cache',cacheDir],project);
 assert.equal(await readFile(join(project,'node_modules','ars-offline-fixture','index.js'),'utf8'),'module.exports = 42;\n');
});
