import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {matchesColdStart,authorizeRecoveryColdStart,completeRecoveryColdStart,matchesColdReadiness,matchesColdAcknowledgement,matchesColdInitialization,inspectColdStageProgress,resumeColdStartAcknowledgement} from '../scripts/writer-loss-cold-start.mjs';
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
 const block=s.slice(s.indexOf('  const assertRecoveryInitializationProtected=async(recordBoundary=true)=>'),s.indexOf('  if (!IS_PRODUCTION)',s.indexOf('  const assertRecoveryInitializationProtected=async(recordBoundary=true)=>')));
 assert.match(block,/recoveryColdStart\.assertCurrent\(\)/);
 assert.match(block,/await assertWriterBeforeCommit\(\)/);
 assert.match(block,/objid IN \(1,2\)/);
 assert.match(block,/flagWriterLeaseLoss/);
 assert.match(block,/shutdownRequested/);
 const sequence=block.slice(block.indexOf('  await assertRecoveryInitializationProtected();'));
 const steps=sequence.split('  await assertRecoveryInitializationProtected();');
 assert.equal(steps.length,23);
 assert.equal(steps[0],'');
 assert.equal(steps.at(-1).trim(),'}');
 assert.match(block,/if\(recoveryColdStart\?\.rehydrationOnly\)\{[\s\S]*?reconstructProtectedState\(database,[\s\S]*?\}else\{\s*await assertRecoveryInitializationProtected\(\);/);
 for(const step of steps.slice(1,-2))assert.match(step.trim(),/^await runRecoverySchemaStage\(/);
 assert.match(steps.at(-2),/if\(recoveryColdStart\)[\s\S]*?loadStateFromNormalized\(database\)[\s\S]*?else await loadDb\(\)/);
 assert.match(sequence,/await loadDb\(\);\s*await assertRecoveryInitializationProtected\(\);/);
});

test('stage history is contiguous and digest-bound, never an authorization',()=>{
 const folder=mkdtempSync(join(tmpdir(),'ars-cold-stages-'));
 const binding={coldDigest:h('a'),attemptDigest:h('b'),pid:456};
 const record=(stage,previousDigest,overrides={})=>{
  const raw=JSON.stringify({schema:1,kind:'writer-loss-cold-start-stage',coldStartDigest:binding.coldDigest,attemptDigest:binding.attemptDigest,previousDigest,processId:binding.pid,stage,stageCount:21,recordedAt:new Date().toISOString(),businessTrafficAllowed:false,...overrides})+'\n';
  writeFileSync(join(folder,'cold-start-stage-'+String(stage).padStart(2,'0')+'.json'),raw);
  return createHash('sha256').update(raw).digest('hex');
 };
 try{
  assert.equal(inspectColdStageProgress(folder,binding).recordedStages,0);
  const first=record(1,binding.attemptDigest);
  assert.equal(inspectColdStageProgress(folder,binding).recordedStages,1);
  record(3,first);
  assert.throws(()=>inspectColdStageProgress(folder,binding),/Noncontiguous/);
  rmSync(join(folder,'cold-start-stage-03.json'));
  record(2,first,{businessTrafficAllowed:true});
  assert.throws(()=>inspectColdStageProgress(folder,binding),/Invalid stage evidence/);
  record(2,first);
  assert.equal(inspectColdStageProgress(folder,binding).recordedStages,2);
  record(1,binding.attemptDigest,{recordedAt:'2025-01-01T00:00:00Z'});
  assert.throws(()=>inspectColdStageProgress(folder,binding),/Invalid stage evidence/);
 }finally{rmSync(folder,{recursive:true,force:true});}
});
test('recovery progress is recorded only after stage protection and never enables replay',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const gui=readFileSync(new URL('../scripts/show-windows-recovery-center.ps1',import.meta.url),'utf8');
 assert.match(s,/recoveryColdStart\.assertCurrent\(\);\s*if\(!recordBoundary\)return;\s*if\(recoveryInitializationBoundary>0\)recoveryColdStart\.recordStage/);
 assert.match(gui,/Recorded initialization checkpoints/);
 assert.match(gui,/last unrecorded operation may have committed/);
});

test('interrupted attempt diagnostics reject incomplete or malformed identity evidence',async()=>{
 const {matchesColdAttempt}=await import('../scripts/writer-loss-cold-start.mjs');
 const a={schema:1,kind:'writer-loss-cold-start-attempt',coldStartDigest:h('a'),processId:456,businessTrafficAllowed:false,recordedAt:new Date().toISOString(),stageCount:21};
 assert.equal(matchesColdAttempt(a,h('a'),456),true);
 for(const patch of [{recordedAt:0},{recordedAt:null},{recordedAt:'invalid'},{processId:0},{schema:2},{businessTrafficAllowed:true},{coldStartDigest:h('b')},{stageCount:22}])assert.equal(matchesColdAttempt({...a,...patch},h('a'),456),false);
 assert.equal(matchesColdAttempt(null,h('a'),456),false);
});
test('diagnostics recheck both present and absent records and retained stage progress',()=>{
 const source=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('export function inspectColdStart('),source.indexOf('export async function resumeColdStartAcknowledgement'));
 assert.match(body,/v\?read\(p\)\.digest===v\.digest:!exists\(p\)/);
 assert.match(body,/!unchanged\(aPath,a\)\|\|!unchanged\(iPath,i\)\|\|!unchanged\(rPath,r\)/);
 assert.equal((body.match(/stableObservation\(\);/g)||[]).length,5);
 assert.match(body,/JSON.stringify\(inspectColdStageProgress\(s.folder,binding\)\)/);
 assert.match(body,/initializationCompletionVerified:false/);
 assert.match(body,/resumeAvailable:false/);
});

test('completed initialization binds all 21 checkpoints and refuses missing or altered evidence',async()=>{
 const {assertCompletedColdStageChain}=await import('../scripts/writer-loss-cold-start.mjs');
 const folder=mkdtempSync(join(tmpdir(),'ars-cold-complete-'));
 const binding={coldDigest:h('a'),attemptDigest:h('b'),pid:456};
 const attempt={stageCount:21};
 let lastDigest=binding.attemptDigest;
 try{
  for(let stage=1;stage<=21;stage++){
   const raw=JSON.stringify({schema:1,kind:'writer-loss-cold-start-stage',coldStartDigest:binding.coldDigest,attemptDigest:binding.attemptDigest,previousDigest:lastDigest,processId:binding.pid,stage,stageCount:21,recordedAt:new Date().toISOString(),businessTrafficAllowed:false})+'\n';
   writeFileSync(join(folder,'cold-start-stage-'+String(stage).padStart(2,'0')+'.json'),raw);
   lastDigest=createHash('sha256').update(raw).digest('hex');
  }
  const initialized={stageCount:21,lastStageDigest:lastDigest};
  assert.equal(assertCompletedColdStageChain(folder,attempt,initialized,binding).recordedStages,21);
  assert.throws(()=>assertCompletedColdStageChain(folder,{},initialized,binding),/binding missing/);
  assert.throws(()=>assertCompletedColdStageChain(folder,attempt,{stageCount:21,lastStageDigest:h('e')},binding),/binding differs/);
  const last=join(folder,'cold-start-stage-21.json'),raw=readFileSync(last,'utf8');
  writeFileSync(last,raw+' ');
  assert.throws(()=>assertCompletedColdStageChain(folder,attempt,initialized,binding),/binding differs/);
  rmSync(last);
  assert.throws(()=>assertCompletedColdStageChain(folder,attempt,initialized,binding),/binding differs/);
 }finally{rmSync(folder,{recursive:true,force:true});}
});
test('native acknowledgement, readiness, business release and diagnostic completion all require the full checkpoint chain',()=>{
 const s=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const sections=[
  ['  readinessProof(){','  businessReleased(actualPid){'],
  ['  businessReleased(actualPid){','export async function verifyRecoveryColdStartDatabase'],
  ['export async function completeRecoveryColdStart','export function matchesColdAttempt'],
  ['export function inspectColdStart','export async function resumeColdStartAcknowledgement']
 ];
 for(const [a,b] of sections)assert.match(s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a))),/assertCompletedColdStageChain\(/);
 assert.match(s,/lastStageDigest:progress.lastDigest/);
 assert.match(s,/\[attempt,initialized,result\].some\(exists\)\|\|stageInventory\(s.folder\).length/);
});

test('interrupted comparison distinguishes exact public table content from changed evidence',async()=>{
 const {compareInterruptedPublicTables}=await import('../scripts/writer-loss-cold-start.mjs');
 const tables={products:{rows:2,sha256:h('a')},customers:{rows:1,sha256:h('b')}};
 const digest=createHash('sha256').update(JSON.stringify(Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex');
 const record={tableSetDigest:digest,tableCount:2};
 assert.equal(compareInterruptedPublicTables(record,tables).matches,true);
 assert.equal(compareInterruptedPublicTables(record,{...tables,products:{rows:3,sha256:h('a')}}).matches,false);
 assert.equal(compareInterruptedPublicTables(record,{products:tables.products}).matches,false);
 assert.throws(()=>compareInterruptedPublicTables(record,{}),/Invalid public table/);
});
test('interrupted comparison is protected and grants no replay permission',()=>{
 const s=readFileSync(new URL('../scripts/writer-loss-approval-workflow.mjs',import.meta.url),'utf8');
 const b=s.slice(s.indexOf('export async function compareInterruptedInitialization'),s.indexOf('async function readInput'));
 for(const token of ['native.withMutex','native.assertStopped','processDefinitelyAbsent','withMaintenanceSession','withMaintenanceTableFence','assertRecoveryDatabaseIdle','schemaAndSequencesVerified:false','automaticReplayAllowed:false','liveRestorePerformed:false'])assert.ok(b.includes(token),token);
 assert.equal((b.match(/await fingerprintPublicTables\(client\)/g)||[]).length,2);
 assert.doesNotMatch(b,/restartIncidentAndVerify|unlink|restoreBackup|recordInitialized/);
});

test('cold-start binding rejects altered selected catalog and sequence baseline',()=>{
 const catalog={schema:1,catalogDigest:h('a'),sequenceDigest:h('b'),catalogCount:12,sequenceCount:1};
 assert.equal(matchesColdStart({...c,recoveryCatalog:catalog},a,{...p,recoveryCatalog:catalog}),true);
 assert.equal(matchesColdStart({...c,recoveryCatalog:{...catalog,sequenceDigest:h('c')}},a,{...p,recoveryCatalog:catalog}),false);
 assert.equal(matchesColdStart(c,a,{...p,recoveryCatalog:catalog}),false);
});

test('interrupted backup binding requires the exact retained archive and complete reviewed inventory',async()=>{
 const {interruptedBackupBinding}=await import('../scripts/writer-loss-cold-start.mjs');
 const {supportBackupInventoryDigest}=await import('../scripts/writer-loss-support-approval.mjs');
 const name='ars-test-with-uploads.dump',stem=name.slice(0,-5);
 const inventory={[name]:h('a'),[name+'.sha256']:h('b'),[stem+'-uploads.zip']:h('c'),[stem+'-uploads.zip.sha256']:h('d')};
 const baseline={incidentDigest:h('e'),tableSetDigest:h('f'),tableCount:2,backupInventoryDigest:supportBackupInventoryDigest(inventory)};
 const review={incidentDigest:baseline.incidentDigest,tableSetDigest:baseline.tableSetDigest,tableCount:2,fullPublicTablesMatched:true,backup:name,backupInventory:inventory};
 assert.equal(interruptedBackupBinding(baseline,review).archiveSha256,h('a'));
 assert.throws(()=>interruptedBackupBinding(baseline,{...review,backup:'../bad.dump'}),/binding differs/);
 assert.throws(()=>interruptedBackupBinding(baseline,{...review,backupInventory:{...inventory,[name]:h('1')}}),/binding differs/);
 assert.throws(()=>interruptedBackupBinding(baseline,{...review,fullPublicTablesMatched:false}),/binding differs/);
});
test('independent interrupted restore must match the prior baseline, not just current live contents',async()=>{
 const {compareInterruptedPublicTables,compareInterruptedRestore}=await import('../scripts/writer-loss-cold-start.mjs');
 const tables={products:{rows:1,sha256:h('a')}};
 const baseline={tableCount:1,tableSetDigest:createHash('sha256').update(JSON.stringify(Object.entries(tables))).digest('hex')};
 const backup={archive:'ars-test-with-uploads.dump',archiveSha256:h('b')};
 const report={backup:backup.archive,sha256:backup.archiveSha256,restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,uploadArchiveChecked:true,tableFingerprints:tables};
 const same=compareInterruptedPublicTables(baseline,tables);
 const changed=compareInterruptedPublicTables(baseline,{products:{rows:2,sha256:h('a')}});
 assert.deepEqual(compareInterruptedRestore(baseline,report,backup,same),{restoredBaselineMatched:true,liveRestoredTablesMatched:true});
 assert.equal(compareInterruptedRestore(baseline,report,backup,changed).liveRestoredTablesMatched,false);
 assert.throws(()=>compareInterruptedRestore(baseline,{...report,liveVolumeMounted:true},backup,same),/isolated restore/);
 assert.throws(()=>compareInterruptedRestore(baseline,{...report,tableFingerprints:{products:{rows:2,sha256:h('a')}}},backup,changed),/retained reviewed baseline/);
});

test('independent interrupted upload comparison uses the retained archive and does not release billing',()=>{
 const s=readFileSync(new URL('../scripts/writer-loss-approval-workflow.mjs',import.meta.url),'utf8');
 const b=s.slice(s.indexOf('export async function compareInterruptedInitialization'),s.indexOf('async function readInput'));
 assert.match(b,/observeWindowsArchivedUploads\(loc.runtime,backup\)/);
 assert.match(b,/compareRecoveryUploads\(archivedUploads,secondUploads\)/);
 assert.match(b,/compareRecoveryUploads\(r.recoveryUploads,archivedUploads\)/);
 assert.match(b,/automaticReplayAllowed:false/);
});

test('write-ahead journal distinguishes a possibly started stage and binds its completion',()=>{
 const folder=mkdtempSync(join(tmpdir(),'ars-cold-intents-'));
 const binding={coldDigest:h('a'),attemptDigest:h('b'),pid:456,journal:2};
 const common={schema:1,coldStartDigest:binding.coldDigest,attemptDigest:binding.attemptDigest,processId:binding.pid,stageCount:21,recordedAt:new Date().toISOString(),businessTrafficAllowed:false};
 const save=(name,record)=>{
  const raw=JSON.stringify(record)+'\n';
  writeFileSync(join(folder,name),raw);return createHash('sha256').update(raw).digest('hex');
 };
 try{
  assert.equal(inspectColdStageProgress(folder,binding).pendingStage,null);
  const intent=save('cold-start-intent-01.json',{...common,kind:'writer-loss-cold-start-intent',stage:1,previousDigest:binding.attemptDigest});
  const pending=inspectColdStageProgress(folder,binding);
  assert.equal(pending.recordedStages,0);assert.equal(pending.pendingStage,1);assert.equal(pending.pendingIntentDigest,intent);
  assert.throws(()=>inspectColdStageProgress(folder,{...binding,journal:1}),/Invalid stage inventory/);
  const completion={...common,kind:'writer-loss-cold-start-stage',stage:1,previousDigest:binding.attemptDigest,intentDigest:intent};
  save('cold-start-stage-01.json',{...completion,intentDigest:h('c')});
  assert.throws(()=>inspectColdStageProgress(folder,binding),/completion intent differs/);
  const digest=save('cold-start-stage-01.json',completion);
  assert.equal(inspectColdStageProgress(folder,binding).pendingStage,null);
  save('cold-start-intent-02.json',{...common,kind:'writer-loss-cold-start-intent',stage:2,previousDigest:digest});
  assert.equal(inspectColdStageProgress(folder,binding).pendingStage,2);
  rmSync(join(folder,'cold-start-intent-01.json'));
  assert.throws(()=>inspectColdStageProgress(folder,binding),/Noncontiguous intent/);
 }finally{rmSync(folder,{recursive:true,force:true});}
});
test('every stage is preceded by a durable intent after the prior completion',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const start=s.indexOf('const assertRecoveryInitializationProtected=async(recordBoundary=true)=>'),end=s.indexOf('await runRecoverySchemaStage(database=>initPostgres(database))',start);
 const block=s.slice(start,end);
 assert.ok(block.indexOf('recordStage(recoveryInitializationBoundary)')<block.indexOf('recordStageIntent(recoveryInitializationBoundary)'));
 assert.match(block,/recoveryInitializationBoundary<=21/);
 assert.match(block,/recordStageIntent\(recoveryInitializationBoundary\);\s*recoveryColdStart.assertCurrent\(\)/);
});

test('recovery schema stages retain all boundaries and use the admitted client without changing ordinary startup',()=>{
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const begin=source.indexOf('const runRecoverySchemaStage=async'),end=source.indexOf('  if(recoveryColdStart){',begin);
 const block=source.slice(begin,end);
 assert.equal((block.match(/await runRecoverySchemaStage\(/g)||[]).length,20);
 assert.match(block,/if\(!recoveryColdStart\)\{await work\(pool\);return;\}/);
 assert.match(block,/runRecoverySchemaTransaction\(pool,\(\)=>assertRecoveryInitializationProtected\(false\),async database=>\{\s*await work\(database\);\s*await assertRecoveryInitializationProtected\(false\);\s*await recoveryColdStart!\.recordSchemaTransaction\(database,recoveryInitializationBoundary\);\s*\}\)/);
 assert.match(block,/ars_invoice_counter/);
 const initializer=source.slice(source.indexOf('const initPostgres ='),source.indexOf('\n};',source.indexOf('const initPostgres =')));
 assert.equal((initializer.match(/database\.query\(/g)||[]).length,6);
 assert.doesNotMatch(initializer,/pool\.query\(/);
});

test('completed schema transaction receipts are verified before listener startup and bound to initialization',()=>{
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const at=source.indexOf('database=>recoveryColdStart!.verifySchemaTransactions(database)');
 assert.ok(at>source.indexOf('await loadDb();',source.indexOf('const runRecoverySchemaStage=async')));
 assert.ok(at<source.indexOf('await finishStartupTransition();',at));
 const cold=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 assert.match(cold,/observed.committedStages!==schemaStageCount/);
 assert.match(cold,/schemaReceiptDigest:verifiedSchemaReceiptDigest/);
 assert.match(cold,/!hex\(verifiedSchemaReceiptDigest\)/);
});

for(const [label,eol] of [['LF','\n'],['CRLF','\r\n']]){
test('recovery hydration cannot rewrite normalized data or seed a database ('+label+')',()=>{
 const checkout=readFileSync(new URL('../server.ts',import.meta.url),'utf8').replace(/\r?\n/g,eol);
 const source=checkout.replace(/\r\n/g,'\n');
 const start=source.indexOf('  if(recoveryColdStart){\n    await runRecoverySchemaStage(async database=>');
 assert.ok(start>=0,'Recovery initialization block missing');
 const end=source.indexOf('  await assertRecoveryInitializationProtected();',start);
 assert.ok(end>start,'Recovery initialization boundary missing');
 const block=source.slice(start,end);
 assert.match(block,/loadStateFromNormalized\(database\)/);
 assert.match(block,/if\(!normalized\)throw Error/);
 assert.doesNotMatch(block,/syncNormalizedFromState|saveStateToNormalized|getCleanBusinessState/);
 assert.match(block,/else await loadDb\(\)/);
});
}
test('native acknowledgement independently compares complete transaction receipts before removing marker',()=>{
 const cold=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const body=cold.slice(cold.indexOf('export async function completeRecoveryColdStart'),cold.indexOf('export function matchesColdAttempt'));
 assert.match(body,/observeDatabaseReceipts\(c.database,receiptBinding,undefined,undefined,writer\)/);
 assert.match(body,/!validRecoveryWriter\(proof.recoveryWriter\)/);
 assert.match(body,/!sameRecoveryWriter\(writer,receipts\?\.recoveryWriter\)/);
 assert.match(body,/!sameRecoveryWriter\(writer,after.recoveryWriter\)/);
 assert.ok(body.indexOf('!sameRecoveryWriter(writer,receipts?.recoveryWriter)')<body.indexOf('fs.unlinkSync(s.marker)'));
 assert.ok(body.indexOf('!sameRecoveryWriter(writer,after.recoveryWriter)')<body.indexOf('fs.unlinkSync(s.marker)'));
 assert.match(body,/receipts.receiptDigest!==i.schemaReceiptDigest/);
 assert.ok(body.indexOf('await fresh();')<body.indexOf('fs.unlinkSync(s.marker)'));
 const bridge=readFileSync(new URL('../scripts/writer-loss-approval-workflow.mjs',import.meta.url),'utf8');
 assert.match(bridge,/async function observeNativeRecoveryReceipts/);
 assert.match(bridge,/database.verifyDatabase\(\)/);
 assert.match(bridge,/await observeRecoveryWriter\(client,\{expected:writer\}\)/);
});

test('recovery background services require business release and recheck each stage',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const b=s.slice(s.indexOf('  const backgroundAllowed=()=>'),s.indexOf('  const outstandingReportTimer='));
 assert.match(b,/if \(!backgroundAllowed\(\) \|\| desktopUpdateMonitor \|\| desktopUpdateDownload\) return/);
 const monitor=b.slice(b.indexOf('desktopUpdateMonitor = startDesktopUpdateMonitor(async signal =>{'));
 assert.match(monitor,/if\(!backgroundAllowed\(\)\)return \{state:'unavailable'\};\s*const offer=await checkDesktopFeed\(/);
 assert.match(monitor,/if\(!signal\.aborted\)automaticDesktopUpdate\?\.observe\(offer\)/);
 assert.match(b,/const automaticPreparationAllowed=\(\)=>platform==='windows'&&!!desktopCheckpoint&&!shutdownRequested&&backgroundAllowed\(\)&&\(!managedDesktopCheckpoint\|\|\(verifiedOperationalRelease&&supportsManagedAutomaticPreparation\(/);
 assert.match(b,/if\(automaticPreparationAllowed\(\)\)automaticDesktopUpdate=createAutomaticDesktopUpdate\(\{download,allowed:automaticPreparationAllowed,idle:idleForPreparation\}\)/);
 const automatic=readFileSync(new URL('../scripts/automatic-desktop-update.mjs',import.meta.url),'utf8');
 assert.match(automatic,/observe\(offer\)\{\s*deferred=undefined;\s*if\(allowed\(\)!==true\|\|/);
 assert.match(automatic,/readyVersion\(offer\)\{\s*if\(allowed\(\)!==true\|\|idle\(\)!==true\|\|/);
 assert.match(b,/runOperationalStages\(backgroundAllowed,/);
 assert.match(b,/runWhatsAppReminders\(pool,backgroundAllowed\)/);
});
