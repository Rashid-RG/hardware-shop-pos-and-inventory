import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildSync } from 'esbuild';

// Exercise the real early-import failure in the same CJS format as dist/server.cjs.
// The fixture never connects to a database and never prints credentials.
test('compiled backend imports load only the permanent runtime before reading secrets',()=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-runtime-bootstrap-')));
  const project=path.join(root,'release'),runtime=path.join(root,'runtime');
  const appRoot=fileURLToPath(new URL('../',import.meta.url));
  const bundle=path.join(root,'probe.cjs');
  const jwt='fixture-'+ 'a'.repeat(48), db='postgresql://fixture:fixture@127.0.0.1:5433/fixture';
  const configuration=`JWT_SECRET=${jwt}\nDATABASE_URL=${db}\n`;
  try{
    fs.mkdirSync(project);fs.mkdirSync(runtime);
    fs.mkdirSync(path.join(runtime,'uploads'));fs.mkdirSync(path.join(runtime,'backups'));
    fs.writeFileSync(path.join(runtime,'.env.local'),configuration);
    // Bundle the actual config module rather than a test imitation.
    buildSync({stdin:{contents:`import { JWT_SECRET, DATABASE_URL, UPLOADS_ROOT_DIR } from './backend/config.ts';\nimport { runtimePaths } from './backend/runtimeConfiguration.ts';\nconsole.log(JSON.stringify({secretLoaded:JWT_SECRET===${JSON.stringify(jwt)},databaseLoaded:DATABASE_URL===${JSON.stringify(db)},uploads:UPLOADS_ROOT_DIR,external:runtimePaths.external}));`,resolveDir:appRoot,sourcefile:'runtime-bootstrap-probe.ts'},bundle:true,platform:'node',format:'cjs',packages:'external',outfile:bundle});
    const env={...process.env,NODE_ENV:'production',NODE_PATH:path.join(appRoot,'node_modules'),DOTENV_CONFIG_QUIET:'true'};
    for(const key of ['ARS_RUNTIME_ROOT','JWT_SECRET','DATABASE_URL','NODE_OPTIONS'])delete env[key];
    const run=(overrides={})=>spawnSync(process.execPath,[bundle],{cwd:project,env:{...env,...overrides},encoding:'utf8',timeout:10000});
    const parse=result=>{assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));};
    assert.deepEqual(parse(run({ARS_RUNTIME_ROOT:runtime})),{secretLoaded:true,databaseLoaded:true,uploads:path.join(runtime,'uploads'),external:true});
    assert.equal(fs.existsSync(path.join(project,'uploads')),false);
    assert.ok(fs.existsSync(path.join(runtime,'uploads','products')));
    // A conflicting inherited secret must fail even if both are strong.
    const conflict=run({ARS_RUNTIME_ROOT:runtime,JWT_SECRET:'b'.repeat(48)});
    assert.notEqual(conflict.status,0);assert.match(conflict.stderr,/conflicts/);
    // The release-local config must not cover a missing permanent secret.
    fs.writeFileSync(path.join(project,'.env.local'),configuration);
    fs.writeFileSync(path.join(runtime,'.env.local'),`DATABASE_URL=${db}\n`);
    const missing=run({ARS_RUNTIME_ROOT:runtime});assert.notEqual(missing.status,0);assert.match(missing.stderr,/missing or conflicts/);
    assert.equal(fs.existsSync(path.join(project,'uploads')),false);
    // Standalone/legacy configuration continues to work.
    assert.deepEqual(parse(run()),{secretLoaded:true,databaseLoaded:true,uploads:path.join(project,'uploads'),external:false});
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
