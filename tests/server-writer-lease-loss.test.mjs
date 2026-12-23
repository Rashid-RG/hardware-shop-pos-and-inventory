import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
test('lost writer lease requires reconciliation and blocks API except diagnostic endpoints',()=>{
 const section=source.slice(source.indexOf("client.on('error', (error) => {"),source.indexOf('const released = await client.query'));
 assert.match(section,/databaseWriteHealthy = false/);
 assert.match(section,/interruptedWriteRequiresReview = true/);
 assert.match(source,/interruptedWriteRequiresReview && req\.path !== '\/health' && req\.path !== '\/ready'/);
 assert.ok(source.indexOf("interruptedWriteRequiresReview && req.path")<source.indexOf("if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method))"));
});
test('writer release verifies unlock and destroys dedicated lease session',()=>{
 const section=source.slice(source.indexOf('const releaseSingleWriterLease'),source.indexOf('const LOGIN_ATTEMPT_LIMIT'));
 assert.match(section,/released !== true/);
 assert.match(section,/await client\.end\(\)/);
});

test('dedicated writer session remains held until business pool drains',()=>{
 const acquisition=source.slice(source.indexOf('const acquireSingleWriterLease'),source.indexOf('const LOGIN_ATTEMPT_LIMIT'));
 assert.match(acquisition,/new Client\(/);
 assert.doesNotMatch(acquisition,/pool\.connect\(/);
 assert.ok(acquisition.indexOf("client.on('error'")<acquisition.indexOf('await client.connect()'));
 const shutdown=source.slice(source.indexOf('const shutdown ='),source.indexOf("process.on('unhandledRejection'"));
 assert.ok(shutdown.indexOf('await pool.end()')<shutdown.indexOf('await releaseSingleWriterLease()'));
 assert.match(shutdown,/Writer loss during pool drain/);
});

test('idle writer monitoring fails closed and continues through pool drain',()=>{
 const start=source.slice(source.indexOf('const verifyWriterRead'),source.indexOf('const acquireSingleWriterLease'));
 assert.match(start,/pg_locks/);assert.match(start,/pid=pg_backend_pid\(\)/);assert.match(start,/confirmIdleWriterHeartbeat/);assert.match(start,/flagWriterLeaseLoss/);assert.match(start,/writerHeartbeatRetrying=true/);
 assert.match(start,/result.rows.length===1&&result.rows\[0\]\?\.owned===true/);
 // A wake check already in progress must pause admission when overdue,
 // without another probe or completion handler on each watchdog tick.
 const watchdog=start.slice(start.indexOf('const startWriterLeaseWatchdog'));
 const tick=watchdog.replace(/\/\/[^\n]*/g,'').replace(/\s+/g,'');
 assert.ok(tick.includes([
  'if(singleWriterLease!==client||interruptedWriteRequiresReview||shutdownRequested)return;',
  'if(singleFlightWriterRead.pending(client)){',
  'if(registeredDesktopNeedsWriterCheck())writerHeartbeatRetrying=true;',
  'return;}',
  'void verifyWriterRead(client,registeredDesktopNeedsWriterCheck()).then(owned=>{'
 ].join('').replace(/\s+/g,'')), 'watchdog must guard the lease, defer pending checks and probe when clear');
 assert.match(start,/return singleFlightWriterRead\(client,async\(\)=>/);
 assert.match(source,/const singleFlightWriterRead=createWriterReadSingleFlight\(\)/);
 const singleFlight=readFileSync(new URL('../scripts/writer-heartbeat-recheck.mjs',import.meta.url),'utf8');
 assert.match(singleFlight,/if\(active\?\.client===client\)return active.promise/);
 assert.match(singleFlight,/if\(active===entry\)active=null/);
 assert.match(source,/client\.on\('end',\(\)=>\{connectionLost=true;flagWriterLeaseLoss/);
 assert.match(source,/startWriterLeaseWatchdog\(client\)/);
 const release=source.slice(source.indexOf('const releaseSingleWriterLease'),source.indexOf('const assertWriterBeforeCommit'));
 assert.ok(release.indexOf('stopWriterLeaseWatchdog()')<release.indexOf('singleWriterLease = null'));
});

test('transient heartbeat verification blocks new operations without resetting persistent failure flags',()=>{
 assert.match(source,/DATABASE_CONNECTION_CHECKING/);
 assert.match(source,/writerHeartbeatRetrying && req.path !== '\/health' && req.path !== '\/ready'/);
 const section=source.slice(source.indexOf('const verifyWriterRead'),source.indexOf('const acquireSingleWriterLease'));
 assert.doesNotMatch(section,/databaseWriteHealthy\s*=\s*true|interruptedWriteRequiresReview\s*=\s*false|recordWriterLoss.*unlink/);
});

test('incident drain is separate from normal shutdown and keeps evidence',()=>{
 assert.match(source,/action==='INCIDENT_DRAIN'/);
 assert.match(source,/incident\.pid!==process\.pid/);
 assert.match(source,/process\.exit\(INCIDENT_DRAIN_EXIT\)/);
 assert.match(source,/recordWriterLoss\(runtimePaths\.root, 'interrupted-write'\)/);
});

test('heartbeat retry excludes queued mutations, scheduled work and startup',()=>{
 const watchdog=source.slice(source.indexOf('const verifyWriterRead'),source.indexOf('const acquireSingleWriterLease'));
 assert.match(watchdog,/pendingMutationRequests===0&&!backgroundMutationActive&&!manualBackupRunning&&!startupGateHeld/);
 assert.match(source,/pendingMutationRequests\+\+/);
 assert.match(source,/pendingMutationRequests--/);
 assert.match(source,/if \(shutdownRequested\) \{\s+mutationAdmission\.refused\(res\);\s+res.status\(503\).json\(\{error:'Application is shutting down. No queued operation was accepted.'/);
});

test('idle pool transport failure pauses registered business admission and checks only the current writer',()=>{
 const section=source.slice(source.indexOf("pool.on('error', (error) => {"),source.indexOf('const parseAllowedShops'));
 assert.match(section,/const writer=singleWriterLease/);
 assert.match(section,/desktopCheckpoint&&writer&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld/);
 assert.match(section,/void verifyWriterRead\(writer,true\)/);
 assert.doesNotMatch(section,/new Client|recordWriterLoss|databaseWriteHealthy\s*=\s*true|interruptedWriteRequiresReview\s*=\s*false/);
 assert.match(source,/createContinuityStartupRetry\(\{eligible,keepChecking:true/);
});
