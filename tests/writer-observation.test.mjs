import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {classifyWriterFailure} from '../scripts/writer-startup-probe.mjs';

// Run the actual server helper without starting a server or opening PostgreSQL.
const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const start=source.indexOf('const retainManagedWriterFailure=');
const end=source.indexOf('const flagWriterLeaseLoss',start);
assert.ok(start>0&&end>start);
const js=stripTypeScriptTypes(source.slice(start,end))+'\nretainManagedWriterFailure';
function fixture(t,overrides={}){
 const control=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-observe-')));
 t.after(()=>fs.rmSync(control,{recursive:true,force:true}));
 const pipe='ars-pos-'+'2'.repeat(32);
 const marker={pid:12,schema:1,reason:'writer-lease-lost',reconciliationRequired:true};
 const checkpoint={pid:12,pipe};
 const context={fs,path,Buffer,classifyWriterFailure,desktopCheckpoint:{},managedDesktopCheckpoint:false,
   process:{pid:12,platform:'win32',env:{ARS_DESKTOP_SHUTDOWN_PIPE:pipe}},
   installedStartupLocations:()=>({control,runtime:control}),checkpointName:()=>'checkpoint',
   readDesktopEvidence:file=>path.basename(file)==='checkpoint'?checkpoint:marker,parseDesktopEvidence:x=>x,
   startupGateHeld:false,shutdownRequested:false,backgroundMutationActive:true,manualBackupRunning:false,
   pendingMutationRequests:0,writerHeartbeatRetrying:false,...overrides};
 const write=vm.runInNewContext(js,context);
 return {marker,checkpoint,files:()=>fs.readdirSync(control),read:()=>JSON.parse(fs.readFileSync(path.join(control,fs.readdirSync(control)[0]),'utf8')),
   save:(err=Error('private details'),activity='unsettled-or-unknown')=>write(err,'heartbeat',{activity})};
}
test('ordinary unsettled loss records only safe categories once without recovery authority',t=>{
 const f=fixture(t);f.save(Object.assign(Error('sensitive'),{code:'ECONNRESET'}));f.save();
 assert.equal(f.files().length,1);assert.match(f.files()[0],/-writer-observation\.json$/);
 const r=f.read();assert.equal(r.classification,'transport-or-server-unavailable');
 assert.equal(r.backgroundMutationActive,true);assert.equal(r.origin,'heartbeat');
 for(const k of ['startupAllowed','recoveryAllowed','automaticReplayAllowed'])assert.equal(r[k],false);
 assert.doesNotMatch(JSON.stringify(r),/sensitive|private details|pipe|Digest|beforeLoss/);
});
test('idle, different incident or different session cannot create a fresh loss report',t=>{
 const f=fixture(t);f.save(undefined,'idle-observed');f.marker.pid++;f.save();f.marker.pid--;f.checkpoint.pid++;f.save();
 assert.deepEqual(f.files(),[]);
});
test('a managed session still uses its original cause record',t=>{
 const f=fixture(t,{managedDesktopCheckpoint:true});f.save(Error('Query read timeout'));
 assert.match(f.files()[0],/-writer-cause\.json$/);assert.equal(f.read().classification,'query-read-timeout');
});
test('missing local evidence cannot throw into writer protection',t=>{
 const f=fixture(t,{readDesktopEvidence(){throw Error('missing');}});f.save();assert.deepEqual(f.files(),[]);
});
test('recovery distinguishes background delay, unsettled activity, stale and negative replies',t=>{
 for(const [message,classification] of [
  ['Wake background deadline','background-settlement-expired'],
  ['Wake background unverified','background-settlement-unverified'],
  ['Writer lock absent','writer-lock-absent'],
  ['Wake stale reply','writer-reply-stale']
 ]){
  const f=fixture(t);f.save(Error(message));
  assert.equal(f.read().classification,classification);
  assert.equal(f.read().recoveryAllowed,false);
  assert.equal(f.read().startupAllowed,false);
 }
});
