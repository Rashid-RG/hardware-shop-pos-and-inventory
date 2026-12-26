import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectRecoveryReconciliation,reviewHintsFor,recentInvoiceSql} from '../scripts/writer-loss-reconciliation-summary.mjs';
import {controlComparisonSql} from '../scripts/writer-loss-financial-reconciliation.mjs';

const expected={database:'hardware_pos_ci',systemIdentifier:'1',databaseOid:'2'};
const blocked={startupAllowed:false,recoveryAllowed:false};
test('review hints distinguish setup limitations, stock data and differences without exposing records',()=>{
 const inventory={...blocked,state:'inventory-review-required',invalidProducts:2,shopsWithDifferences:1,shopsWithoutValidMapping:1,product:'private'};
 assert.deepEqual(reviewHintsFor('inventory',inventory),['product-data','valuation-difference','inventory-setup']);
 assert.deepEqual(reviewHintsFor('inventory',{...inventory,recoveryAllowed:true}),[]);
 assert.deepEqual(reviewHintsFor('inventory',{...inventory,state:'no-coverage'}),[]);
 assert.deepEqual(reviewHintsFor('payroll',{...blocked,state:'payroll-control-review-required',shopsWithExceptions:{salary:1,epf:2,secret:1}}),['salary','epf']);
 assert.deepEqual(reviewHintsFor('imports',{...blocked,state:'import-control-review-required',counts:{'evidence-review':1,'balance-difference':1}}),['balance-difference','import-documents']);
});

test('only the optional diagnostic view includes fixed hints from the same read-only snapshot',async()=>{
 const calls=[];
 const client={async query(sql){
  calls.push(sql);
  if(sql.includes('FROM pg_control_system()'))return {rows:[{database:'hardware_pos_ci',system_identifier:'1',database_oid:'2',read_only:true,snapshot:true}]};
  if(sql===controlComparisonSql)return {rows:['posting-disabled','unmapped','mapping-review','mismatch'].map(status=>({status,source:'private-shop',balance:987654}))};
  if(/^(BEGIN |SET LOCAL |SAVEPOINT |RELEASE SAVEPOINT |ROLLBACK)/.test(sql))return {};
  throw Error('Unrelated check unavailable');
 }};
 const original=await inspectRecoveryReconciliation(client,expected);
 assert.equal(original.sections.financial,'review-required');
 assert.equal('reviewHints' in original,false);
 assert.ok(!calls.includes(recentInvoiceSql));
 calls.length=0;
 const {reviewHints,...same}=await inspectRecoveryReconciliation(client,expected,true);
 assert.deepEqual(same,original);
 assert.equal(reviewHints.recentInvoice,'unavailable');
 assert.ok(calls.includes('ROLLBACK TO SAVEPOINT recovery_recent_invoice'));
 assert.equal(calls.filter(q=>q===recentInvoiceSql).length,1);
 assert.equal(same.recoveryAllowed,false);
 assert.equal(same.startupAllowed,false);
 assert.equal(same.accountingVerified,false);
 assert.deepEqual(reviewHints.financial,['balance-difference','posting-off','mapping-missing','mapping-invalid']);
 assert.doesNotMatch(JSON.stringify(reviewHints),/private-shop|987654/);
 assert.equal(calls[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 assert.equal(calls.at(-1),'ROLLBACK');
 assert.equal(calls.filter(q=>q===controlComparisonSql).length,1);
 const wrong=await inspectRecoveryReconciliation(client,{...expected,databaseOid:'3'},true);
 assert.equal(wrong.consistentAcrossSections,false);
 assert.equal('reviewHints' in wrong,false);
});

test('support copy is an explicit local action with no approval, database access or automatic transmission',()=>{
 const s=readFileSync(new URL('../scripts/show-windows-recovery-center.ps1',import.meta.url),'utf8');
 const block=s.slice(s.indexOf('function Get-ArsSupportSummary'),s.indexOf('function Get-ArsCashierSummary'));
 assert.equal((block.match(/Clipboard\]::SetText/g)||[]).length,1);
 assert.ok(block.includes('$copySummary.Add_Click({'));
 assert.ok(block.indexOf('$copySummary.Add_Click({')<block.indexOf('Clipboard]::SetText'));
 assert.match(block,/Clipboard\]::SetText\(\$script:supportSummary\)/);
 assert.doesNotMatch(block,/Start-Process|Invoke-WebRequest|Invoke-RestMethod|WriteAll|Set-Content|\.PerformClick|\.mjs|\.ShowDialog/);
});

import {retainedReviewHint} from '../scripts/writer-loss-inspection.mjs';
test('saved incident can resume only an absent step, never replace conflicting evidence',()=>{
 const denied={startupAllowed:false,recoveryAllowed:false};
 const report={...denied,reviewEntry:'retained',checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true}};
 const decision={...denied,state:'approval-preflight-blocked'};
 const args={report,decision,receipt:'restore-receipt-matched',request:'request-missing',evidence:{state:'evidence-missing'}};
 const check=(change,want)=>assert.equal(retainedReviewHint({...args,...change}),want);
 check({},'resume-request');
 check({request:'request-matched'},'resume-snapshot');
 check({request:'request-invalid-or-stale'},'request-conflict');
 check({evidence:{state:'evidence-invalid-or-stale'}},'snapshot-conflict');
 check({receipt:'restore-receipt-invalid'},'receipt-conflict');
 check({report:{...report,reviewEntry:'new'}},'check-failed');
 check({decision:{...decision,recoveryAllowed:true}},'check-failed');
 report.checks.restoreReceiptMatched=false;
 check({receipt:'restore-receipt-missing'},'resume-receipt');
 check({receipt:'restore-receipt-missing',request:'request-matched'},'receipt-conflict');
 report.checks.noDatabaseActivityObserved=false;
 check({receipt:'restore-receipt-missing'},'check-failed');
});

test('Dell-like gaps, changed evidence and disabled closure remain distinct without granting recovery',()=>{
 const denied={startupAllowed:false,recoveryAllowed:false};
 const sections={business:'selected-checks-match',financial:'review-required',stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage',inventory:'review-required'};
 const report={...denied,reviewEntry:'retained',checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true,sections}};
 const decision={...denied,state:'approval-preflight-blocked'};
 const evidence={state:'evidence-matched',sections:{...sections}};
 const args={report,decision,receipt:'restore-receipt-matched',evidence,closureEnabled:false};
 assert.equal(retainedReviewHint(args),'checks-open');
 for(const k of Object.keys(sections))sections[k]='selected-checks-match';
 assert.equal(retainedReviewHint(args),'snapshot-changed');
 evidence.sections={...sections};
 decision.state='approval-preflight-matched';
 assert.equal(retainedReviewHint(args),'closure-disabled');
 assert.equal(retainedReviewHint({...args,closureEnabled:'true'}),'closure-disabled');
 assert.equal(retainedReviewHint({...args,closureEnabled:true}),'review-only');
 assert.deepEqual(decision,{...denied,state:'approval-preflight-matched'});
});

import {mkdtemp,realpath,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {inspectWriterLoss} from '../scripts/writer-loss-inspection.mjs';
import {recordWriterLossReview} from '../scripts/writer-loss-review.mjs';
import {verifyFollowupRecord,followupComparisonStatus,verifyWriterLossArtifacts,operatorFindingsBlocked,findingFollowupScope,retainFindingFollowup,findingFollowupStatus} from '../scripts/writer-loss-artifacts.mjs';

for(const reason of ['writer-lease-lost','interrupted-write']){
 test('verified incident files preserve negative operator answers without disclosing notes: '+reason,async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'ars-review-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const marker=join(root,'.ars-writer-loss.json');
  const original=JSON.stringify({schema:1,reason,reconciliationRequired:true,pid:process.pid,recordedAt:new Date().toISOString()});
  await writeFile(marker,original);
  const {incidentDigest}=await inspectWriterLoss(root);
  const dir=join(root,'writer-loss-evidence',incidentDigest);
  await mkdir(dir,{recursive:true});
  const hashes={};
  const notes={
   previousSession:'Last session settled - Unable to verify | Record private-fixture',
   invoices:'Last invoices - Matches | Record private-fixture | Note - Difference found | Record historic',
   payments:'Payments and balances - Difference found | Record private-fixture',
   inventory:'Stock changes - Matches | Record private-fixture',
   accounting:'Accounting entries - Unable to verify | Record private-fixture'
  };
  for(const category of ['databaseIdentity','recoverableBackup',...Object.keys(notes)]){
   const data=JSON.stringify({schema:1,incidentDigest,category,operatorFinding:notes[category]});
   await writeFile(join(dir,category+'.json'),data);
   hashes[category]=createHash('sha256').update(data).digest('hex');
  }
  await recordWriterLossReview(root,hashes,'RECORD INCIDENT REVIEW');
  const result=await verifyWriterLossArtifacts(root);
  assert.equal(result.state,'artifact-integrity-matched');
  assert.deepEqual(result.unresolvedFindings,['previousSession','payments','accounting']);
  assert.equal(operatorFindingsBlocked(result),true);
  assert.equal(result.recoveryAllowed,false);
  assert.equal(result.startupAllowed,false);
  assert.doesNotMatch(JSON.stringify(result),/private-fixture|historic/);
  const sections={business:'selected-checks-match',financial:'review-required',stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage',inventory:'review-required'};
  const report={...result,reviewEntry:'retained',reviewIncident:incidentDigest,checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true,sections}};
  const evidence={state:'evidence-matched',evidenceDigest:'e'.repeat(64),sections:{...sections}};
  const scope=findingFollowupScope(report,evidence);
  assert.deepEqual(scope.topics,result.unresolvedFindings);
  assert.equal(findingFollowupScope({...report,reviewEntry:'new'},evidence),null);
  assert.equal(findingFollowupScope(report,{...evidence,sections:{...sections,financial:'no-coverage'}}),null);
  assert.equal(findingFollowupScope({...report,checks:{...report.checks,restoreReceiptMatched:false}},evidence),null);
  const pair={state:'distinct-admin-credentials-verified',credentialsVerified:true,distinctAccountsVerified:true,startupAllowed:false,recoveryAllowed:false,
   operator:{id:'private-operator',revisionDigest:'a'.repeat(64)},reviewer:{id:'private-reviewer',revisionDigest:'b'.repeat(64)}};
  const save=(binding=scope,accounts=pair)=>retainFindingFollowup(root,binding,accounts,'private-reference');
  await assert.rejects(save(scope,{...pair,reviewer:{...pair.reviewer,id:pair.operator.id}}));
  await assert.rejects(save({...scope,topics:['payments']}));
  await assert.rejects(save({...scope,incidentDigest:'d'.repeat(64)}));
  assert.equal(await findingFollowupStatus(root,scope),'missing');
  const attempts=await Promise.allSettled([save(),save()]);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(await findingFollowupStatus(root,scope),'recorded');
  assert.equal(await findingFollowupStatus(root,{...scope,evidenceDigest:'d'.repeat(64)}),'conflict');
  const receipt=join(dir,'operator-followup.json');
  const saved=await readFile(receipt,'utf8');
  assert.doesNotMatch(saved,/private-|password/);
  assert.equal(JSON.parse(saved).recoveryAllowed,false);
  await assert.rejects(save());
  assert.equal(await readFile(receipt,'utf8'),saved);
  assert.deepEqual(await verifyWriterLossArtifacts(root),result);
  const verify=(accounts=pair,ref='private-reference',binding=scope)=>verifyFollowupRecord(root,binding,accounts,ref);
  const proof=await verify();
  assert.equal(proof.state,'followup-rechecked');
  assert.equal(proof.startupAllowed,false);
  assert.equal(proof.recoveryAllowed,false);
  assert.doesNotMatch(JSON.stringify(proof),/private-/);
  await assert.rejects(verify(pair,'wrong-reference'));
  await assert.rejects(verify({...pair,operator:pair.reviewer,reviewer:pair.operator}));
  await assert.rejects(verify({...pair,reviewer:{...pair.reviewer,revisionDigest:'c'.repeat(64)}}));
  await assert.rejects(verify({...pair,credentialsVerified:false}));
  await assert.rejects(verify(pair,'private-reference',{...scope,topics:['payments']}));
  await assert.rejects(verify(pair,'private-reference',{...scope,evidenceDigest:'c'.repeat(64)}));
  assert.equal(await followupComparisonStatus(root,scope),'pending');
  const observation=join(dir,'protected-followup-'+proof.reviewDigest+'.json');
  const resultOnFile={schema:1,state:'protected-followup-observed',reviewDigest:proof.reviewDigest,incidentDigest,
   evidenceDigest:scope.evidenceDigest,closureBinding:null,fullPublicTablesMatched:true,sectionStatusesMatched:true,startupAllowed:false,recoveryAllowed:false};
  await writeFile(observation,JSON.stringify(resultOnFile),{flag:'wx'});
  assert.equal(await followupComparisonStatus(root,scope),'on-file');
  await assert.rejects(writeFile(observation,'duplicate',{flag:'wx'}),{code:'EEXIST'});
  assert.deepEqual(await verifyWriterLossArtifacts(root),result);
  await writeFile(observation,JSON.stringify({...resultOnFile,recoveryAllowed:true}));
  assert.equal(await followupComparisonStatus(root,scope),'unavailable');
  await writeFile(receipt,'{}');
  assert.equal(await findingFollowupStatus(root,scope),'conflict');
  await assert.rejects(save());
  await writeFile(join(dir,'payments.json'),'{}');
  const changed=await verifyWriterLossArtifacts(root);
  assert.equal(changed.state,'artifact-mismatch');
  assert.equal(changed.unresolvedFindings,undefined);
  assert.equal(await readFile(marker,'utf8'),original);
 });
}

// Run the real handoff control flow against simulated Windows and database
// boundaries. No installed paths, services, credentials or live restore.
import {reviewSectionMatches} from '../scripts/writer-loss-credit-review.mjs';
import {runInNewContext} from 'node:vm';
test('protected follow-up compares under the fence without issuing a closure binding',async()=>{
 const source=readFileSync(new URL('../scripts/writer-loss-authenticated-handoff.mjs',import.meta.url),'utf8');
 const code=source.slice(source.indexOf('export async function observeAuthenticatedHandoff')).replace('export ','').replaceAll('import.meta.url',JSON.stringify(import.meta.url));
 const match=source.slice(source.indexOf('export function matchesProtectedObservation'),source.indexOf('async function readConfig')).replace('export ','');
 const keys=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
 const sections=Object.fromEntries(keys.map(k=>[k,'selected-checks-match']));
 const expected={database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'12'};
 const root='/fixture',incidentDigest='a'.repeat(64),topics=['payments'],evidenceDigest='b'.repeat(64);
 const yes=async()=>true;
 for(const failure of ['none','account','balance','backup','active']){
  let checks=0,saved,closed=false;
  const client=class{
   on(){} async connect(){} async end(){}
   async query(q){return {rows:[q.includes('pg_control_system')?expected:{others:failure==='active'?1:0,prepared:0,visible:true}]};}
  };
  const boundary={keys,reviewSectionMatches,hex:v=>/^[a-f0-9]{64}$/.test(v),process:{platform:'win32'},URL,
   blocked:{startupAllowed:false,recoveryAllowed:false},isAbsolute:()=>true,resolve:v=>v,realpath:async v=>v,
   samePath:(a,b)=>a===b,lstat:async()=>({isDirectory:()=>true}),fileURLToPath:()=>root,join:(...args)=>args.join('/'),
   installedStartupLocations:()=>({runtime:root,control:root}),evidenceFile:()=>({record:{version:'1.0.53'},digest:'fixed'}),
   validateInstalledDatabaseBinding:()=>expected,readConfig:()=>({options:expected,digest:'fixed'}),
   inspectWriterLoss:()=>({incidentDigest}),validDrain:()=>true,matchingReleaseReview:()=>true,
   verifyIncidentBackup:()=>({state:'archive-integrity-matched',incidentDigest,uploadsIncluded:true}),
   backupInventory:()=>({}),sameBackupInventory:()=>true,inspectReconciliationEvidence:()=>({state:'evidence-matched',evidenceDigest,sections,allSectionsAvailable:true}),
   verifyWriterLossArtifacts:()=>({state:'artifact-integrity-matched',unresolvedFindings:topics}),
   verifyRecoveryCredentials:async()=>{if(++checks===3&&failure==='account')throw Error('account changed');},
   verifyFollowupRecord:()=>({state:'followup-rechecked',reviewDigest:'c'.repeat(64),observationOnly:true,recoveryAllowed:false,startupAllowed:false}),
   restoreForFullComparison:()=>({}),pg:{Client:client},withMaintenanceSession:(c,d,work)=>work({owner:expected,assertActive:yes}),
   withMaintenanceTableFence:(c,s,work)=>work({assertActive:yes}),fingerprintPublicTables:()=>({}),
   compareRestoredTables:()=>{if(failure==='backup')throw Error('mismatch');return {tableCount:125};},
   inspectRecoveryReconciliation:()=>({consistentAcrossSections:true,allSectionsAvailable:true,recoveryAllowed:false,
    sections:failure==='balance'?{...sections,financial:'review-required'}:sections}),
   assertFingerprintMatch:()=>{},assertRecoveryDatabaseIdle:yes,createHash,
   makeClosureBinding:()=>{closed=true;throw Error('unexpected closure');},
   open:async(path,flag)=>{assert.match(path,/protected-followup-/);assert.equal(flag,'wx');return {writeFile:async raw=>{saved=JSON.parse(raw);},sync:yes,close:yes};}
  };
  const handoff=runInNewContext(match+'\n'+code+'\nobserveAuthenticatedHandoff',boundary);
  const result=await handoff(root,expected,{},{},'OBSERVE FINDING FOLLOWUP',
   {assertMutex:yes,assertIncidentStopped:yes,assertNativeService:yes,reviewNativeRelease:()=>({})},{incidentDigest,topics,evidenceDigest});
  assert.equal(closed,false);
  assert.equal(result.startupAllowed,false);
  assert.equal(result.recoveryAllowed,false);
  if(failure==='none'){
   assert.equal(result.state,'protected-followup-observed');
   assert.equal(saved.closureBinding,null);
   assert.equal(result.closureBindingPrepared,false);
   assert.equal(checks,3);
  }else{
   assert.equal(result.state,'protected-review-unavailable',failure);
   assert.equal(saved,undefined);
  }
 }
});

import {verifyRestartReadiness} from '../scripts/verify-installed-release-readiness.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';

test('restart confirmation requires a fresh business response bound to the consumed receipt',async t=>{
 const version='1.0.53',pid=4312;
 const receipt={schema:1,kind:'writer-loss-restart-result',incidentDigest:'1'.repeat(64),authorizationDigest:'2'.repeat(64),
  coldStartDigest:'3'.repeat(64),initializedDigest:'4'.repeat(64),releaseDigest:'5'.repeat(64),version,processId:pid,
  readinessObserved:true,liveRestorePerformed:false,recordedAt:new Date().toISOString()};
 const source=readFileSync(new URL('../scripts/writer-loss-cold-start.mjs',import.meta.url),'utf8');
 const methods=source.slice(source.indexOf('  releasedAcknowledgement()'),source.indexOf('\n });',source.indexOf('  releasedAcknowledgement()')));
 const ack=source.slice(source.indexOf('export function matchesColdAcknowledgement'),source.indexOf('export function inspectColdStart')).replace('export ','');
 let held=true,stored={...receipt};
 const session=runInNewContext(ack+'\nlet releasedDigest; ({'+methods+'})',{
  marker:'hold',pid,attemptDigest:'attempt',otherMarkers:[],attempt:'attempt',initialized:'init',result:'result',
  exists:()=>held,read:name=>({digest:name==='init'?receipt.initializedDigest:name,record:()=>name==='result'?stored:{}}),
  matchesColdInitialization:()=>true,assertCompletedColdStageChain:()=>{},stageBinding:()=>({}),
  s:{saved:{digest:receipt.coldStartDigest}},c:receipt,hex:s=>/^[a-f0-9]{64}$/.test(s),
  bytes:r=>Buffer.from(JSON.stringify(r)+'\n'),hash:b=>createHash('sha256').update(b).digest('hex')
 });
 const backend=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const slice=(from,to)=>{
  const i=backend.indexOf(from),j=backend.indexOf(to,i);
  assert.ok(i>=0&&j>i);
  return backend.slice(i,j);
 };
 let middleware;
 const lease={};
 const wake={writerHeartbeatRetrying:false,writerRecheckPending:undefined,stale:false};
 const ready=runInNewContext(
  slice('let recoveryBusinessReleased=false;', 'const NODE_ENV =')+
  slice('// Controlled test startup is a readiness-only','// Early admission checks')+
  '(async(req,res)=>{'+slice('const operationalReady=!nativeHandoffRequested()&&recoveryBusinessAllowed();','  } catch (error) {')+'})',
  {app:{use:fn=>{middleware=fn;}},recoveryColdStart:{...session,readinessProof:()=>({recoveryColdStartDigest:receipt.coldStartDigest})},
   nativeHandoffRequested:()=>false,process:{pid},buildPackage:{version},lease,singleWriterLease:lease,
   get writerHeartbeatRetrying(){return wake.writerHeartbeatRetrying;},
   get writerRecheckPending(){return wake.writerRecheckPending;},
   registeredDesktopNeedsWriterCheck:()=>wake.stale,
   databaseWriteHealthy:true,shutdownRequested:false,interruptedWriteRequiresReview:false,observeRecoveryWriter:async()=>({})});
 const checkout=()=>middleware({method:'POST',path:'/api/checkout'},{setHeader(){},status(n){return {json:()=>n};}},()=>200);
 const response=async (address,expectedStatus=200)=>{
  let body,code=200,cache;
  await ready({socket:{remoteAddress:address}},{
   status(n){code=n;return this;},
   set(name,value){this.setHeader(name,value);return this;},
   setHeader(name,value){if(name==='Cache-Control')cache=value;},
   json:v=>{body=v;}
  });
  assert.equal(code,expectedStatus);
  assert.equal(cache,'no-store');
  return body;
 };
 assert.equal(checkout(),503);
 assert.equal((await response('127.0.0.1')).operationalReady,false);
 assert.equal(session.businessReleased(pid),false);
 held=false;
 assert.equal(session.businessReleased(pid+1),false);
 stored={...receipt,incidentDigest:'6'.repeat(64)};
 assert.equal(session.businessReleased(pid),false);
 assert.equal(session.releasedAcknowledgement(),undefined);
 stored=receipt;
 // Even with a valid restart receipt, no intermediate wake state can
 // advertise business readiness or acknowledge the restart.
 for(const key of ['writerHeartbeatRetrying','writerRecheckPending','stale']){
  const previous=wake[key];
  wake[key]=key==='writerRecheckPending'?{client:lease}:true;
  const checking=await response('127.0.0.1',503);
  assert.deepEqual({...checking},{ok:false,status:'checking',database:'connection-checking'},key);
  wake[key]=previous;
 }
 const healthy=await response('127.0.0.1');
 assert.equal(healthy.operationalReady,true);
 assert.equal(checkout(),200);
 assert.equal((await response('192.0.2.1')).restartAcknowledgement,undefined);
 let reply=healthy,calls=0,status=200;
 const server=createServer((req,res)=>{calls++;res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(reply));});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close();});
 const request=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(url,options)=>{
  assert.equal(url,'http://127.0.0.1:3000/api/ready');
  return request('http://127.0.0.1:'+server.address().port+'/api/ready',options);
 });
 const verify=(lock=async()=>true)=>verifyRestartReadiness(receipt,lock);
 const confirmed=await verify();
 assert.equal(confirmed.state,'incident-restarted');
 assert.equal(confirmed.businessTrafficConfirmed,true);
 for(const patch of [{processId:pid+1},{buildVersion:'1.0.52'},{restartAcknowledgement:'c'.repeat(64)},
  {restartAcknowledgement:undefined},{operationalReady:undefined,businessTrafficAllowed:undefined},
  {operationalReady:false,businessTrafficAllowed:false},{businessTrafficAllowed:false},
  {recoveryWriter:{}},{recoveryColdStartDigest:receipt.coldStartDigest},{recoveryReadinessOnly:true}]){
  reply={...healthy,...patch};
  const before=calls;
  const result=await verify();
  assert.equal(result.state,'restart-readiness-unconfirmed');
  assert.equal(result.businessTrafficConfirmed,false);
  assert.equal(calls,before+1);
 }
 reply=healthy;
 let locks=0;
 assert.equal((await verify(async()=>++locks===1)).operationalReady,false);
 status=503;
 const before=calls;
 assert.equal((await verify()).operationalReady,false);
 assert.equal(calls,before+1);
 assert.equal((await verify(async()=>false)).operationalReady,false);
 assert.equal(calls,before+1);
});
