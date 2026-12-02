import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {interruptedReadinessLaunchEnabled} from '../scripts/writer-loss-closure-policy.mjs';
import {assertPreparedReadinessLaunch} from '../scripts/writer-loss-cold-start.mjs';
test('readiness-only restart cannot be enabled by a launch parameter',()=>{
 assert.equal(interruptedReadinessLaunchEnabled,false);
 assert.throws(()=>assertPreparedReadinessLaunch({},'a'.repeat(64),'b'.repeat(64)));
});
test('readiness-only path never runs schema stages or releases billing',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const b=s.slice(s.indexOf('  if(recoveryColdStart?.rehydrationOnly){'),s.indexOf('  await runRecoverySchemaStage(database=>initPostgres(database));'));
 assert.match(b,/loadStateFromNormalized\(database\)/);
 assert.match(b,/verifyPriorTransactions\(database\)/);
 assert.doesNotMatch(b,/await loadDb\(|recordStageIntent|recordSchemaTransaction/);
 const c=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const path=c.slice(c.indexOf('function captureReadinessOnlyRestart'));
 assert.match(path,/businessReleased\(_actualPid\)\{return false;\}/);
 assert.match(path,/recordStage:unavailable,recordStageIntent:unavailable,recordSchemaTransaction:unavailable/);
 assert.doesNotMatch(path,/unlinkSync|renameSync/);
});
