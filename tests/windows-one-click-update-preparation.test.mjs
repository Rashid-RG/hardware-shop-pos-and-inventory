import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createDesktopDownload} from '../scripts/desktop-update-download.mjs';
test('Windows one-click prepares signed release and retries failed build without downloading again',async()=>{
 const state=await mkdtemp(join(tmpdir(),'ars-one-click-'));
 const calls=[];
 let fail=true;
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',
  configReader:async()=>({feed:'fixture',trust:'fixture'}),
  download:async({expectedVersion,onProgress})=>{calls.push('download');onProgress({receivedBytes:100,totalBytes:100,bytesPerSecond:100});return {available:true,version:expectedVersion};},
  stage:async()=>{calls.push('stage');return {phase:'source-staged'};},
  build:async()=>{calls.push('build');if(fail)throw Error('fixture failure');return {phase:'build-staged'};}
 });
 const settled=async phase=>{for(let n=0;n<200;n++){if(updater.status().phase===phase){await delay(1);return;}await delay(5);}throw Error('Unexpected update state '+updater.status().phase);};
 try{
  assert.equal(updater.prepareOneClick('1.0.0'),false);
  assert.equal(updater.prepareOneClick('1.1.0'),true);
  assert.equal(updater.prepareOneClick('1.1.0'),false);
  await settled('build-failed');
  assert.deepEqual(calls,['download','stage','build']);
  fail=false;
  assert.equal(updater.prepareOneClick('1.1.0'),true);
  await settled('build-staged');
  assert.deepEqual(calls,['download','stage','build','build']);
  assert.equal(updater.prepareOneClick('1.1.0'),false);
  assert.equal(updater.status().backupAt,undefined);
  assert.notEqual(updater.status().activationApproved,true);
 }finally{await updater.stop();await rm(state,{recursive:true,force:true});}
});
test('Windows one-click cancellation does not start staging or build',async()=>{
 const state=await mkdtemp(join(tmpdir(),'ars-one-click-cancel-'));
 let entered=false;
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',
  configReader:async()=>({feed:'fixture',trust:'fixture'}),
  download:async({signal})=>{entered=true;await delay(10000,undefined,{signal});throw Error('unexpected');},
  stage:async()=>assert.fail('staging after cancellation'),
  build:async()=>assert.fail('building after cancellation')
 });
 try{
  assert.equal(updater.prepareOneClick('1.1.0'),true);
  for(let n=0;n<200&&!entered;n++)await delay(5);
  assert.equal(entered,true);
  assert.equal(updater.cancel(),true);
  await updater.stop();
  assert.equal(updater.status().phase,'cancelled');
 }finally{await updater.stop();await rm(state,{recursive:true,force:true});}
});
test('Linux does not enable Windows one-click preparation',()=>{
 const updater=createDesktopDownload({state:tmpdir(),platform:'linux',currentVersion:'1.0.0'});
 assert.equal(updater.prepareOneClick('1.1.0'),false);
});

test('manual preparation rejects invalid receipts and ignores unexpected activation fields',async()=>{
 const state=await mkdtemp(join(tmpdir(),'ars-manual-receipts-'));
 let stageReceipt={phase:'build-staged'},buildReceipt={phase:'backup-ready'};
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',
  configReader:async()=>({feed:'fixture',trust:'fixture'}),
  download:async({expectedVersion})=>({available:true,version:expectedVersion}),
  stage:async()=>stageReceipt,build:async()=>buildReceipt});
 const settled=async phase=>{for(let n=0;n<200;n++){if(updater.status().phase===phase){await delay(1);return;}await delay(5);}assert.fail('Unexpected state '+updater.status().phase);};
 try{
  assert.equal(updater.start('1.1.0'),true);await settled('verified');
  assert.equal(updater.prepare('1.1.0'),true);await settled('stage-failed');
  stageReceipt={phase:'source-staged',activationApproved:true,version:'9.9.9'};
  assert.equal(updater.prepare('1.1.0'),true);await settled('source-staged');
  assert.equal(updater.status().version,'1.1.0');assert.notEqual(updater.status().activationApproved,true);
  assert.equal(updater.prepareBuild('1.1.0'),true);await settled('build-failed');
  buildReceipt={phase:'build-staged',activationApproved:true,recoveryFolder:'unverified'};
  assert.equal(updater.prepareBuild('1.1.0'),true);await settled('build-staged');
  assert.notEqual(updater.status().activationApproved,true);assert.equal(updater.status().recoveryFolder,undefined);
 }finally{await updater.stop();await rm(state,{recursive:true,force:true});}
});
test('late progress cannot overwrite verified release or restart stopped coordinator',async()=>{
 const state=await mkdtemp(join(tmpdir(),'ars-late-progress-'));
 let report;
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',
  configReader:async()=>({feed:'fixture',trust:'fixture'}),
  download:async({expectedVersion,onProgress})=>{report=onProgress;report({receivedBytes:100,totalBytes:100,bytesPerSecond:10});return {available:true,version:expectedVersion};}});
 try{
  assert.equal(updater.start('1.1.0'),true);
  for(let n=0;n<200&&updater.status().phase!=='verified';n++)await delay(5);
  assert.equal(updater.status().phase,'verified');
  report({receivedBytes:1,totalBytes:100,bytesPerSecond:1});
  assert.equal(updater.status().phase,'verified');assert.equal(updater.status().receivedBytes,100);
  await updater.stop();
  assert.equal(updater.start('1.2.0'),false);
  assert.equal(updater.prepareOneClick('1.2.0'),false);
  assert.equal(updater.prepare('1.1.0'),false);
 }finally{await updater.stop();await rm(state,{recursive:true,force:true});}
});

test('idle wait does not cancel active download and shutdown rejects further operations',async()=>{
 const state=await mkdtemp(join(tmpdir(),'ars-idle-wait-'));
 let finish,entered=false;
 const gate=new Promise(resolve=>{finish=resolve;});
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',
  configReader:async()=>({feed:'fixture',trust:'fixture'}),
  download:async({expectedVersion,signal})=>{entered=true;await gate;assert.equal(signal.aborted,false);return {available:true,version:expectedVersion};},
  stage:async()=>({phase:'source-staged'})});
 try{
  assert.equal(updater.start('1.1.0'),true);
  let settled=false;
  const waiting=updater.waitForIdle().then(()=>{settled=true;});
  for(let n=0;n<200&&!entered;n++)await delay(5);
  assert.equal(entered,true);assert.equal(settled,false);
  assert.equal(updater.start('1.2.0'),false);
  finish();await waiting;
  assert.equal(updater.status().phase,'verified');
  assert.equal(updater.prepare('1.1.0'),true);await updater.waitForIdle();
  assert.equal(updater.status().phase,'source-staged');
  await updater.stop();
  assert.equal(updater.prepareBuild('1.1.0'),false);
  assert.equal(updater.start('1.2.0'),false);
 }finally{finish();await updater.stop();await rm(state,{recursive:true,force:true});}
});

test('Mint one-click retries signed isolated staging without a second download or Windows build',async t=>{
 const state=await mkdtemp(join(tmpdir(),'ars-mint-one-click-'));const calls=[];let fail=true;
 const updater=createDesktopDownload({state,platform:'linux-mint',currentVersion:'1.0.0',
  configReader:async()=>({feed:'fixture',trust:'fixture'}),
  download:async({expectedVersion})=>{calls.push('download');return {available:true,version:expectedVersion};},
  stage:async()=>{calls.push('stage');if(fail)throw Error('fixture');return {phase:'build-staged'};},
  build:async()=>assert.fail('Mint must not invoke Windows build')});
 t.after(async()=>{await updater.stop();await rm(state,{recursive:true,force:true});});
 assert.equal(updater.prepareOneClick('1.1.0'),true);await updater.waitForIdle();
 assert.equal(updater.status().phase,'stage-failed');fail=false;
 assert.equal(updater.prepareOneClick('1.1.0'),true);await updater.waitForIdle();
 assert.equal(updater.status().phase,'build-staged');assert.deepEqual(calls,['download','stage','stage']);
 assert.notEqual(updater.status().activationApproved,true);assert.equal(updater.status().backupAt,undefined);
 assert.equal(updater.prepareOneClick('1.1.0'),false);
});

test('isolated Windows build supplies separate empty npm user and global configuration files',async()=>{
 const source=await (await import('node:fs/promises')).readFile(new URL('../scripts/verify-windows-staged-release.ps1',import.meta.url),'utf8');
 const start=source.indexOf('$buildHome = Join-Path');
 const end=source.indexOf("$diagnostic='fingerprint'",start);
 assert.ok(start>=0&&end>start);
 const build=source.slice(start,end);
 assert.match(build,/\$userConfig = Join-Path \$buildHome 'user\.npmrc'/);
 assert.match(build,/\$globalConfig = Join-Path \$buildHome 'global\.npmrc'/);
 assert.match(build,/\[IO\.File\]::WriteAllText\(\$userConfig,''\)/);
 assert.match(build,/\[IO\.File\]::WriteAllText\(\$globalConfig,''\)/);
 assert.match(build,/\$env:NPM_CONFIG_USERCONFIG = \$userConfig/);
 assert.match(build,/\$env:NPM_CONFIG_GLOBALCONFIG = \$globalConfig/);
 assert.match(build,/\$env:NPM_CONFIG_CACHE = Join-Path \$buildHome 'npm-cache'/);
 assert.match(build,/if \(\$key -notin \$allowed\)/);
 assert.match(build,/ci --include=dev --ignore-scripts --no-audit --no-fund/);
 assert.match(build,/--ignore-scripts run build/);
 assert.match(build,/foreach \(\$key in \$saved.Keys\).*SetEnvironmentVariable/);
 assert.doesNotMatch(build,/\$emptyConfig/);
});

test('Windows one-click observes retained prepared release after restart without another download',async t=>{
 const state=await mkdtemp(join(tmpdir(),'ars-retained-build-'));
 const calls=[];
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.6',
  inspectPrepared:async({version})=>{calls.push(version);return {phase:'build-staged',activationApproved:true};},
  download:async()=>assert.fail('unexpected download'),stage:async()=>assert.fail('unexpected staging'),build:async()=>assert.fail('unexpected build')});
 t.after(async()=>{await updater.stop();await rm(state,{recursive:true,force:true});});
 assert.equal(updater.prepareOneClick('1.0.7'),true);await updater.waitForIdle();
 assert.equal(updater.status().phase,'build-staged');assert.deepEqual(calls,['1.0.7']);
 assert.notEqual(updater.status().activationApproved,true);assert.equal(updater.status().backupAt,undefined);
});
test('invalid retained build stays blocked and can be reviewed again without overwriting',async t=>{
 const state=await mkdtemp(join(tmpdir(),'ars-invalid-retained-build-'));let valid=false;
 const updater=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.6',
  inspectPrepared:async()=>{if(!valid){const error=Error('fixture');error.stderr='ARS_PREPARATION_FAILURE=fingerprint';throw error;}return {phase:'build-staged'};},
  download:async()=>assert.fail('unexpected download'),build:async()=>assert.fail('unexpected build')});
 t.after(async()=>{await updater.stop();await rm(state,{recursive:true,force:true});});
 assert.equal(updater.prepareOneClick('1.0.7'),true);await updater.waitForIdle();
 assert.equal(updater.status().phase,'build-failed');assert.equal(updater.status().failureReason,'fingerprint');
 valid=true;assert.equal(updater.prepareOneClick('1.0.7'),true);await updater.waitForIdle();
 assert.equal(updater.status().phase,'build-staged');assert.equal(updater.status().failureReason,undefined);
});
