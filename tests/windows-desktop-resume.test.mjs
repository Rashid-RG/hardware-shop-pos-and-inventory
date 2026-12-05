import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {desktopWriterCheckDue,createWriterReadSingleFlight,confirmIdleWriterHeartbeat} from '../scripts/writer-heartbeat-recheck.mjs';

test('normal interval does not pause; sleep gaps and backwards clock changes require verification',()=>{
 assert.equal(desktopWriterCheckDue(10000,12000),false);
 assert.equal(desktopWriterCheckDue(10000,18000),false);
 for(const [a,b] of [[10000,18001],[10000,9999],[0,10000],[NaN,10000],[10000,NaN]])assert.equal(desktopWriterCheckDue(a,b),true);
});
test('readiness and watchdog share a same-client read only, never a replacement writer',async()=>{
 const run=createWriterReadSingleFlight(), a={},b={};
 let calls=0,completeA;
 const p=run(a,()=>{calls++;return new Promise(resolve=>{completeA=resolve;});});
 const q=run(a,()=>{calls++;return false;});
 assert.equal(p,q);
 await Promise.resolve();
 assert.equal(calls,1);
 const different=run(b,()=>{calls++;return false;});
 assert.equal(await different,false);
 completeA(true);
 assert.equal(await p,true);
 assert.equal(await run(a,()=>{calls++;return true;}),true);
 assert.equal(calls,3);
});
test('failed reads do not cache success or bypass the next verification',async()=>{
 const run=createWriterReadSingleFlight(), client={};
 await assert.rejects(run(client,()=>{throw Error('lost');}),/lost/);
 assert.equal(await run(client,()=>false),false);
});
test('sleep verification does not forgive explicit missing ownership or a write epoch change',async()=>{
 let attempts=0,epoch=0n;
 assert.equal(await confirmIdleWriterHeartbeat(async()=>false,{eligible:()=>true,onRetry:()=>attempts++}),false);
 await assert.rejects(confirmIdleWriterHeartbeat(async()=>{epoch++;throw Error('Query read timeout');},{eligible:()=>true,onRetry:()=>attempts++,activityEpoch:()=>epoch}));
 assert.equal(attempts,0);
});
test('business admission, commit fence and native shutdown retain independent safety gates',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const s=read('server.ts');
 assert.match(s,/registeredDesktopNeedsWriterCheck\(\)&&singleWriterLease/);
 assert.match(s,/await verifyWriterRead\(lease,registeredDesktopNeedsWriterCheck\(\)\)/);
 assert.match(s,/const assertWriterBeforeCommit = async/);
 assert.match(s,/installTransactionFence\(pool, assertWriterBeforeCommit/);
 assert.match(s,/desktopCheckpoint&&!desktopCheckpoint\.finishShutdown/);
 assert.match(s,/drainIncidentSession\(runtimePaths.root,process.pid,incidentDigest/);
 const host=read('scripts/windows-desktop-host.cs');
 assert.match(host,/!windowsSessionEnding/);
 assert.match(host,/OpenRecoveryCenter\(\)/);
 assert.match(read('scripts/windows-native-desktop-shutdown.cs'),/reply.Result=="REVIEW_REQUIRED"/);
});
