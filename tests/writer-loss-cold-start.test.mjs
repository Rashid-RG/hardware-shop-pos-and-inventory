import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {matchesColdStart,authorizeRecoveryColdStart,completeRecoveryColdStart,matchesColdReadiness,matchesColdAcknowledgement,matchesColdInitialization,resumeColdStartAcknowledgement} from '../scripts/writer-loss-cold-start.mjs';
const h=c=>c.repeat(64),project=resolve('fixture'),database={database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'};
const release={project,version:'1.0.1',digest:h('a'),serverDigest:h('b')};
const a={project,version:release.version,serverDigest:release.serverDigest,binding:{incidentDigest:h('c'),releaseDigest:release.digest,finalBackupDigest:h('d'),database}};
const p={kind:'writer-loss-operational-activation-prepared',incidentDigest:h('c'),authorizationDigest:h('e'),pendingDigest:h('f'),reviewDigest:h('1'),attemptDigest:h('2'),tableSetDigest:h('3'),tableCount:2,release,database,childExited:true,writerReclaimed:true,operationalReady:false,startupAllowed:false,recoveryAllowed:false};
const c={schema:1,kind:'writer-loss-cold-start',incidentDigest:p.incidentDigest,authorizationDigest:p.authorizationDigest,pendingDigest:p.pendingDigest,preparedDigest:h('4'),reviewDigest:p.reviewDigest,attemptDigest:p.attemptDigest,tableSetDigest:p.tableSetDigest,tableCount:p.tableCount,releaseDigest:release.digest,serverDigest:release.serverDigest,version:release.version,project,database,backupInventoryDigest:h('d'),configurationDigest:h('5'),databaseBindingDigest:h('6'),businessTrafficAllowed:false,operationalReady:false};
test('cold startup binds exact release, reviewed data, and blocked traffic',()=>{
 assert.equal(matchesColdStart(c,a,p),true);
 for(const change of [{businessTrafficAllowed:true},{tableSetDigest:h('7')},{releaseDigest:h('7')},{pendingDigest:h('7')},{database:{...database,databaseOid:'999'}}])assert.equal(matchesColdStart({...c,...change},a,p),false);
});
test('live cold-start creation and completion remain disabled',async()=>{
 await assert.rejects(authorizeRecoveryColdStart(),/awaits native/);
 await assert.rejects(completeRecoveryColdStart(),/awaits native/);
});
test('startup and scheduled business traffic remain behind cold-start verification',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(s,/await verifyRecoveryColdStartDatabase\(client,recoveryColdStart/);
 assert.match(s,/recoveryColdStart\.recordInitialized\(process.pid\)/);
 assert.match(s,/!nativeHandoffRequested\(\)&&recoveryBusinessAllowed\(\)/);
 assert.match(s,/if\(nativeCoordinator\|\|!recoveryBusinessAllowed\(\)/);
});

test('interrupted acknowledgement requires the same live startup attempt and result binding',()=>{
 const proof={recoveryColdStartDigest:h('a'),recoveryStartupAttemptDigest:h('b')};
 assert.equal(matchesColdReadiness(proof,h('a'),h('b')),true);
 assert.equal(matchesColdReadiness({...proof,recoveryStartupAttemptDigest:h('c')},h('a'),h('b')),false);
 const result={schema:1,kind:'writer-loss-restart-result',incidentDigest:h('a'),authorizationDigest:h('b'),coldStartDigest:h('c'),initializedDigest:h('d'),releaseDigest:h('e'),version:'1.0.1',processId:456,recordedAt:new Date().toISOString(),readinessObserved:true,liveRestorePerformed:false};
 assert.equal(matchesColdAcknowledgement(result,result),true);
 assert.equal(matchesColdAcknowledgement({...result,processId:457},result),false);
 assert.equal(matchesColdAcknowledgement({...result,initializedDigest:h('f')},result),false);
 assert.equal(matchesColdAcknowledgement({...result,readinessObserved:false},result),false);
});
test('continuation remains disabled before native access',async()=>{
 await assert.rejects(resumeColdStartAcknowledgement(),/awaits native/);
});

test('default backend guard blocks cold startup and only the captured binding is used for recovery',()=>{
 const guard=readFileSync(new URL('../backend/maintenanceStartupGuard.ts',import.meta.url),'utf8');
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(guard,/assertNoWriterLoss[\s\S]*?\.ars-writer-cold-start\.json/);
 assert.match(server,/else if\(recoveryColdStart\)recoveryColdStart\.assertCurrent\(\);else assertNoWriterLoss/);
 assert.match(server,/coldAuthorizationDigest:recoveryColdStart\?\.record\.authorizationDigest/);
 assert.match(server,/Recovery requires the installed local production listener/);
});

test('initialized recovery must match the exact recorded attempt and process',()=>{
 const recordedAt=new Date().toISOString(),pid=456,cold=h('a'),attempt=h('b'),releaseDigest=h('c'),version='1.0.1';
 const a={schema:1,kind:'writer-loss-cold-start-attempt',coldStartDigest:cold,processId:pid,recordedAt,businessTrafficAllowed:false};
 const i={schema:1,kind:'writer-loss-cold-start-initialized',coldStartDigest:cold,attemptDigest:attempt,processId:pid,version,releaseDigest,recordedAt,businessTrafficAllowed:false};
 const check=(x,y)=>matchesColdInitialization(x,y,cold,attempt,pid,version,releaseDigest);
 assert.equal(check(a,i),true);
 for(const change of [{schema:2},{recordedAt:'invalid'},{processId:457},{coldStartDigest:h('d')},{businessTrafficAllowed:true}])assert.equal(check({...a,...change},i),false);
 for(const change of [{schema:2},{recordedAt:'invalid'},{attemptDigest:h('e')},{releaseDigest:h('e')},{processId:457},{version:'other'},{businessTrafficAllowed:true}])assert.equal(check(a,{...i,...change}),false);
 assert.equal(check(null,i),false);assert.equal(check(a,null),false);
});
test('business release uses strict acknowledgement and refuses invalid or changing evidence',()=>{
 const s=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const body=s.slice(s.indexOf('  businessReleased(actualPid){'),s.indexOf('export async function verifyRecoveryColdStartDatabase'));
 assert.match(body,/a\.digest!==attemptDigest/);
 assert.match(body,/matchesColdInitialization\(/);
 assert.match(body,/incidentDigest:c\.incidentDigest/);
 assert.match(body,/matchesColdAcknowledgement\(v\.record\(\),expected\)/);
 assert.match(body,/read\(result\)\.digest===v\.digest/);
 assert.match(body,/catch\{return false;\}/);
});

test('every recovery initialization stage has a protection boundary before the next stage',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const block=s.slice(s.indexOf('  const assertRecoveryInitializationProtected=async()=>'),s.indexOf('  if (!IS_PRODUCTION)',s.indexOf('  const assertRecoveryInitializationProtected=async()=>')));
 assert.match(block,/recoveryColdStart\.assertCurrent\(\)/);
 assert.match(block,/await assertWriterBeforeCommit\(\)/);
 assert.match(block,/objid IN \(1,2\)/);
 assert.match(block,/flagWriterLeaseLoss/);
 assert.match(block,/shutdownRequested/);
 const sequence=block.slice(block.indexOf('  await assertRecoveryInitializationProtected();'));
 const steps=sequence.split('  await assertRecoveryInitializationProtected();');
 assert.equal(steps.length,23);
 assert.equal(steps[0],'');
 assert.equal(steps.at(-1).trim(),'');
 for(const step of steps.slice(1,-1))assert.match(step.trim(),/^await (?:init\w+\(|pool\.query\(|loadDb\()/);
 assert.match(sequence,/await loadDb\(\);\s*await assertRecoveryInitializationProtected\(\);/);
});
