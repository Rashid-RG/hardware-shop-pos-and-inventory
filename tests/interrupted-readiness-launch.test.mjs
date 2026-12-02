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
 assert.match(b,/reconstructProtectedState\(database,/);
 assert.match(b,/verifyHydrationObservation\(reconstructed.observation\)/);
 assert.match(b,/db=reconstructed.state/);
 assert.match(b,/verifyPriorTransactions\(database\)/);
 assert.doesNotMatch(b,/await loadDb\(|recordStageIntent|recordSchemaTransaction/);
 const c=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const path=c.slice(c.indexOf('function captureReadinessOnlyRestart'),c.indexOf('// Native observation binds'));
 assert.match(path,/businessReleased\(actualPid\)\{\s*if\(!interruptedOperationalReleaseEnabled\|\|!verified\|\|!hydrationVerified[\s\S]*?return false;/);
 assert.match(path,/return verifyRetainedInterruptedRelease/);
 assert.match(path,/recordStage:unavailable,recordStageIntent:unavailable,recordSchemaTransaction:unavailable/);
 assert.doesNotMatch(path,/unlinkSync|renameSync/);
});

test('native acknowledgement requires exact readiness-only HTTP binding',async()=>{
 const {matchesInterruptedReadinessProof,observeInterruptedReadiness}=await import('../scripts/writer-loss-cold-start.mjs');
 const h=c=>c.repeat(64);
 const binding={pid:123,version:'1.0.1',coldStartDigest:h('a'),attemptDigest:h('b'),preparationDigest:h('c'),originalAttemptDigest:h('d'),initializedDigest:h('e')};
 const proof={processId:123,buildVersion:'1.0.1',recoveryReadinessOnly:true,recoveryColdStartDigest:h('a'),recoveryStartupAttemptDigest:h('b'),recoveryPreparationDigest:h('c'),recoveryOriginalAttemptDigest:h('d'),recoveryReadinessInitializedDigest:h('e'),businessTrafficAllowed:false,schemaReplayAllowed:false};
 assert.equal(matchesInterruptedReadinessProof(proof,binding),true);
 for(const patch of [{processId:124},{buildVersion:'1.0.2'},{recoveryReadinessOnly:false},{recoveryOriginalAttemptDigest:h('f')},{recoveryReadinessInitializedDigest:h('f')},{businessTrafficAllowed:true},{schemaReplayAllowed:true}])assert.equal(matchesInterruptedReadinessProof({...proof,...patch},binding),false);
 await assert.rejects(observeInterruptedReadiness(),/disabled/);
});
test('native readiness observation does not release the recovery hold',()=>{
 const c=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const b=c.slice(c.indexOf('export async function observeInterruptedReadiness'),c.indexOf('export function matchesPreparedHydrationObservation'));
 assert.match(b,/observeInterruptedReadinessOnly/);
 assert.match(b,/observeDatabaseReceipts/);
 assert.match(b,/await fresh\(\),second=await fresh\(\)/);
 assert.match(b,/interrupted-readiness-observation.json/);
 assert.match(b,/businessTrafficAllowed:false/);
 assert.doesNotMatch(b,/unlinkSync|renameSync|restartIncidentAndVerify/);
});

test('live readiness reconstruction must match the signed rehearsal and remain blocked',async()=>{
 const {matchesPreparedHydrationObservation}=await import('../scripts/writer-loss-cold-start.mjs');
 const digest='a'.repeat(64),observation={state:'hydration-state-reconstruction-verified',queryCount:18,observationVersion:2,stateReconstructed:true,observationDigest:digest,applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false};
 assert.equal(matchesPreparedHydrationObservation(observation,digest),true);
 for(const patch of [{queryCount:17},{observationVersion:1},{stateReconstructed:false},{observationDigest:'b'.repeat(64)},{applicationHydrated:true},{startupAllowed:true},{automaticReplayAllowed:true}])assert.equal(matchesPreparedHydrationObservation({...observation,...patch},digest),false);
 const s=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 assert.match(s,/!verified\|\|!hydrationVerified/);
});

test('graphical launch remains disabled and has no automatic retry or billing release',async()=>{
 const {launchPreparedInterruptedReadiness}=await import('../scripts/writer-loss-cold-start.mjs');
 await assert.rejects(launchPreparedInterruptedReadiness(),/disabled/);
 const c=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const b=c.slice(c.indexOf('export async function launchPreparedInterruptedReadiness'),c.indexOf('function retainIdentical'));
 assert.equal((b.match(/await native\.launchInterruptedReadinessOnly/g)||[]).length,1);
 assert.match(b,/await observeInterruptedReadiness/);
 assert.doesNotMatch(b,/unlinkSync|renameSync/);
 const workflow=readFileSync(new URL('../scripts/writer-loss-approval-workflow.mjs',import.meta.url),'utf8');
 const native=workflow.slice(workflow.indexOf('async function observeNativeRecoveryReceipts'),workflow.indexOf('export async function observeRecoveredReadiness'));
 assert.match(native,/IN SHARE MODE NOWAIT/);
 assert.match(native,/compareInterruptedPublicTables/);
 assert.match(native,/compareRecoveryCatalog/);
 assert.match(native,/compareRecoveryUploads/);
});

test('operational release is independently disabled and requires a protected final publication',async()=>{
 const {interruptedOperationalReleaseEnabled}=await import('../scripts/writer-loss-closure-policy.mjs');
 const {activateInterruptedOperationalRelease,exportInterruptedOperationalRequest}=await import('../scripts/writer-loss-cold-start.mjs');
 assert.equal(interruptedOperationalReleaseEnabled,false);
 await assert.rejects(activateInterruptedOperationalRelease(),/disabled/);
 await assert.rejects(exportInterruptedOperationalRequest(),/disabled/);
 const c=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const activation=c.slice(c.indexOf('export async function activateInterruptedOperationalRelease'));
 assert.match(activation,/verifyConfiguredOperationalApproval/);
 assert.match(activation,/await assertProtected\(\);await current\(\)/);
 assert.ok(activation.indexOf('retainIdentical(f.archive')<activation.indexOf('fs.unlinkSync(s.marker)'));
 assert.ok(activation.indexOf('retainIdentical(f.release')<activation.indexOf('fs.unlinkSync(s.marker)'));
 assert.match(activation,/ready.businessTrafficAllowed!==true\|\|ready.operationalReady!==true/);
});

test('operational publication retains evidence and never retries after uncertain readiness',()=>{
 const source=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const b=source.slice(source.indexOf('export async function activateInterruptedOperationalRelease'));
 const unlink=b.indexOf('fs.unlinkSync(s.marker)');
 assert.ok(unlink>0);
 assert.equal((b.match(/fs\.unlinkSync\(s\.marker\)/g)||[]).length,1);
 for(const evidence of ['retainIdentical(f.archive,s.saved.raw)','retainIdentical(f.release,raw)','await assertProtected();await current();','read(s.marker).raw.equals(s.saved.raw)']){
  assert.ok(b.indexOf(evidence)>=0&&b.indexOf(evidence)<unlink,evidence);
 }
 const after=b.slice(unlink);
 assert.match(after,/if\(!published\)throw Error/);
 assert.match(after,/businessOnly:true/);
 assert.match(after,/Do not retry or restart automatically/);
 assert.doesNotMatch(after,/launchInterruptedReadinessOnly|restartIncidentAndVerify|retain\(s\.marker/);
 const guard=source.slice(source.indexOf('function verifyRetainedInterruptedRelease'),source.indexOf('export async function exportInterruptedOperationalRequest'));
 assert.match(guard,/archive\.raw\.equals\(s\.saved\.raw\)/);
 assert.match(guard,/verifyConfiguredOperationalApproval/);
 assert.match(guard,/catch\{return false;\}/);
});
