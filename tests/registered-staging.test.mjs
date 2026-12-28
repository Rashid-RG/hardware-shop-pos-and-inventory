import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,copyFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {renderStagingConfig} from '../cloud/account-broker/prepare-staging-config.mjs';
import {registeredFixture} from './registered-recovery-fixture.mjs';
import {handleEdgeRequest} from '../cloud/account-broker/worker.mjs';

const source=new URL('../cloud/account-broker/',import.meta.url);
const template=await readFile(new URL('wrangler.example.toml',source),'utf8');
const options={origin:'https://recovery-test.example.org',clientId:'fixture.apps.googleusercontent.com',
 databaseId:randomUUID(),requestNamespace:'3761',sensitiveNamespace:'3762'};
test('a separate, explicit TEST switch keeps staging private and the existing setup off by default',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'ars-check-config-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 for(const name of ['prepare-staging-config.mjs','wrangler.example.toml'])await copyFile(new URL(name,source),join(folder,name));
 const run=flag=>execFileSync(process.execPath,['prepare-staging-config.mjs',...Object.values(options),flag],{cwd:folder,stdio:'pipe'});
 assert.throws(()=>run('--unknown'));
 assert.doesNotMatch(renderStagingConfig(template,options),/REGISTERED_RECOVERY/);
 run('--registered-recovery-test');
 const config=await readFile(join(folder,'wrangler.toml'),'utf8');
 assert.equal(config,renderStagingConfig(template,{...options,registeredRecovery:true}));
 assert.match(config,/\[vars\]\s+REGISTERED_RECOVERY_TEST = "true"/);
 assert.doesNotMatch(config,/YOUR_|REPLACE_WITH|GOOGLE_CLIENT_SECRET|REGISTERED_RECOVERY_KEY|^routes?\s*=/m);
 assert.throws(()=>run('--registered-recovery-test'));
 for(const origin of ['https://production-test.example.org','http://test.example.org','https://test.workers.dev','https://test.example.org/path'])
  assert.throws(()=>renderStagingConfig(template,{...options,origin,registeredRecovery:true}));
 for(const bad of ['workers_dev = true','route = "example.org/*"','GOOGLE_CLIENT_SECRET = "unused"'])
  assert.throws(()=>renderStagingConfig(bad.startsWith('workers_dev')?template.replace('workers_dev = false',bad):bad+'\n'+template,{...options,registeredRecovery:true}));
});
test('free hosting is bound to the exact staging Worker name, with preview and public routing disabled at setup',()=>{
 const origin='https://ars-account-broker-staging.fixture.workers.dev';
 const config=renderStagingConfig(template,{...options,origin,registeredRecovery:true});
 assert.ok(config.includes('PUBLIC_ORIGIN = "'+origin+'"'));
 assert.match(config,/^workers_dev = false$/m);
 assert.match(config,/^preview_urls = false$/m);
 assert.throws(()=>renderStagingConfig(template,{...options,origin}));
 for(const host of ['workers.dev','ars-mail-relay-staging.fixture.workers.dev','ars-account-recovery-production.fixture.workers.dev',
  'ars-account-broker-staging.extra.fixture.workers.dev','ars-account-broker-staging.-invalid.workers.dev','preview-ars-account-broker-staging.fixture.workers.dev'])
  assert.throws(()=>renderStagingConfig(template,{...options,origin:'https://'+host,registeredRecovery:true}));
});
test('production bindings disable phone recovery and activity even on a custom hostname',async t=>{
 const f=await registeredFixture(t);
 const keys={password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'fixture-drive'};
 await f.enroll(keys);
 const pc=f.desktop(),requestId=await pc.identify();
 for(const [key,value] of [['SERVICE_ROLE','account-recovery'],['SERVICE_ID',randomUUID()],['PRODUCTION_ENABLED','true'],['WORKERS_SUBDOMAIN','fixture']]){
  f.env[key]=value;
  const context=await f.first.client.inspectDevice({deviceId:f.deviceId,expectedEmail:f.expectedEmail});
  assert.equal(context.phoneActivity,undefined);
  await assert.rejects(pc.client.recoverRegistered({requestId,expectedEmail:f.expectedEmail,otp:await f.otp()}));
  delete f.env[key];
 }
 assert.equal(f.db.prepare('SELECT attempts FROM registered_recovery').get().attempts,0);
});
test('every registered endpoint requires both edge limits before reading any owner credentials',async t=>{
 const f=await registeredFixture(t),allow={limit:async()=>({success:true})},deny={limit:async()=>({success:false})};
 for(const action of ['enroll','recover','check']){
  const probe=overrides=>handleEdgeRequest(new Request(f.env.PUBLIC_ORIGIN+'/v1/registered/'+action,
   {method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json'},body:'{}'}),{...f.env,...overrides});
  assert.equal((await probe({})).status,503);
  assert.equal((await probe({REQUEST_LIMIT:allow,SENSITIVE_LIMIT:deny})).status,429);
  assert.equal((await probe({REQUEST_LIMIT:deny,SENSITIVE_LIMIT:allow})).status,429);
 }
});
