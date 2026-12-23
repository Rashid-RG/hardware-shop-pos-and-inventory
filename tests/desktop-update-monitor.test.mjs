import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {startDesktopUpdateMonitor,inspectDesktopFeedConfig,readDesktopFeedConfig,checkDesktopFeed} from '../scripts/desktop-update-monitor.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync} from 'node:crypto';

test('desktop feed check recovers from offline status and stops with the POS', {timeout: 3000}, async () => {
 let calls = 0;
 let latestSignal;
 const monitor = startDesktopUpdateMonitor(async signal => {
  latestSignal = signal;
  if (++calls === 1) throw Error('Offline');
  return {state: 'available', version: '1.1.0'};
 }, 40);
 try {
  assert.deepEqual(monitor.status(), {state: 'checking'});
  while (monitor.status().state === 'checking') await delay(5);
  assert.deepEqual(monitor.status(), {state: 'unavailable'});
  while (monitor.status().state === 'unavailable') await delay(5);
  assert.deepEqual(monitor.status(), {state: 'available', version: '1.1.0'});
 } finally {
  monitor.stop();
 }
 assert.equal(latestSignal.aborted, true);
 const before = calls;
 await delay(60);
 assert.equal(calls, before);
});

test('manual checks coalesce with background checks and respect cooldown', {timeout:3000}, async()=>{
 let calls=0, release;
 const gate=new Promise(resolve=>{release=resolve;});
 const monitor=startDesktopUpdateMonitor(async()=>{calls++;await gate;return {state:'current'};},60000);
 try{
  const first=monitor.checkNow(),second=monitor.checkNow();
  assert.equal(calls,1);assert.equal(monitor.details().checking,true);
  release();await Promise.all([first,second]);assert.equal(monitor.details().state,'current');assert.ok(monitor.details().checkedAt);
  await monitor.checkNow();assert.equal(calls,1);
 }finally{monitor.stop();}
});

test('missing feed and trust are distinguished without network requests',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ars-feed-config-'));
 try{
  assert.equal((await inspectDesktopFeedConfig(dir)).issue,'missing-trust');
  const {publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  await writeFile(join(dir,'release-signing-public.pem'),publicKey.export({type:'spki',format:'pem'}));
  assert.deepEqual(await checkDesktopFeed(dir,dir,'windows','1.0.0'),{state:'unconfigured',configurationIssue:'missing-feed'});
  assert.equal(await readDesktopFeedConfig(dir),null);
  await writeFile(join(dir,'release-feed-url.txt'),'http://example.invalid/windows/');
  assert.equal((await inspectDesktopFeedConfig(dir)).issue,'invalid-feed');
  await assert.rejects(()=>readDesktopFeedConfig(dir),/Invalid desktop update/);
  await writeFile(join(dir,'release-feed-url.txt'),'https://example.invalid/windows/');
  assert.equal((await readDesktopFeedConfig(dir)).feed,'https://example.invalid/windows/');
  await writeFile(join(dir,'release-signing-public.pem'),'not a key');
  assert.equal((await inspectDesktopFeedConfig(dir)).issue,'invalid-trust');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('temporary feed outage retries early, then restores normal check interval',async()=>{
 const {nextFeedCheckDelay}=await import('../scripts/desktop-update-monitor.mjs');
 const normal=6*3600000;
 assert.equal(nextFeedCheckDelay(normal,'unavailable',1),900000);
 assert.equal(nextFeedCheckDelay(normal,'unavailable',2),1800000);
 assert.equal(nextFeedCheckDelay(normal,'unavailable',20),normal);
 for(const s of ['current','available','unconfigured'])assert.equal(nextFeedCheckDelay(normal,s,0),normal);
 assert.equal(nextFeedCheckDelay(50,'unavailable',1),50);
});

test('a backwards clock correction cannot suppress a fresh feed check',async t=>{
 let clock=500000,calls=0;
 t.mock.method(Date,'now',()=>clock);
 const monitor=startDesktopUpdateMonitor(async()=>({state:++calls===1?'available':'current'}),60000);
 try{
  assert.equal((await monitor.checkNow()).state,'available');
  clock-=120000;
  assert.equal((await monitor.checkNow()).state,'current');
  assert.equal(calls,2);
 }finally{monitor.stop();}
});
