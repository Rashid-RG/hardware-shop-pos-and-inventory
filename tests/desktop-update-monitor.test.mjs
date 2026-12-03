import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {startDesktopUpdateMonitor} from '../scripts/desktop-update-monitor.mjs';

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
