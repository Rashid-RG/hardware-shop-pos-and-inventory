import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {writerCommitReadDeadlineMs,classifyWriterFailure} from '../scripts/writer-startup-probe.mjs';
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
test('ordinary startup does not enqueue a periodic probe before its transaction and gate checks finish',()=>{
 const acquisition=source.slice(source.indexOf('const acquireSingleWriterLease'),source.indexOf('const finishStartupTransition'));
 assert.match(acquisition,/if\(nativeCoordinator\)startWriterLeaseWatchdog\(client\)/);
 assert.match(acquisition,/client\.on\('error'/);
 assert.match(acquisition,/client\.on\('end'/);
 const finish=source.slice(source.indexOf('async function startServer()'));
 assert.match(finish,/await finishStartupTransition\(\);\s*desktopCheckpoint\?\.startupFinished\(\);\s*if\(!nativeCoordinator&&singleWriterLease\)startWriterLeaseWatchdog\(singleWriterLease\)/);
});
test('larger per-query deadline is bounded to managed startup, not runtime commits',()=>{
 assert.equal(writerCommitReadDeadlineMs(true),20000);
 for(const value of [false,undefined,null,1,'true'])assert.equal(writerCommitReadDeadlineMs(value),5000);
 const s=source.slice(source.indexOf('const assertWriterBeforeCommit'),source.indexOf('const acquireTransactionFence'));
 assert.match(s,/query_timeout:writerCommitReadDeadlineMs\(managedDesktopCheckpoint&&startupGateHeld\)/);
 assert.match(s,/lease\.query<\{ owned: boolean \}>\(ownershipProbe\)\.catch\(error=>\{flagWriterLeaseLoss\(lease,error,'commit'\);throw error;\}\)/);
 assert.match(s,/result.rows\[0\]\?\.owned !== true/);
 assert.doesNotMatch(s,/new Client|\.connect\(|retry/);
});
test('diagnostic categories cannot leak arbitrary error text',()=>{
 assert.equal(classifyWriterFailure(new Error('Query read timeout')),'query-read-timeout');
 assert.equal(classifyWriterFailure({code:'ECONNRESET',message:'password=private'}),'transport-or-server-unavailable');
 assert.equal(classifyWriterFailure({code:'unknown',message:'password=private'}),'unclassified');
 assert.equal(classifyWriterFailure(new Error('Dedicated writer session ended.')),'session-ended');
 const s=source.slice(source.indexOf('const retainManagedWriterFailure'),source.indexOf('const flagWriterLeaseLoss'));
 assert.match(s,/startupAllowed:false,recoveryAllowed:false/);
 assert.match(s,/fs\.openSync\(file,'wx'/);
 assert.doesNotMatch(s,/error\.message/);
});
