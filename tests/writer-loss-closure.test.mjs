import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {closeWriterLossIncident,rehearseWriterLossClosure,inspectWriterLossClosure,rehearseWriterLossRestart,authorizeWriterLossRestart,rehearseWriterLossRestartResult,inspectInterruptedWriterRestart} from '../scripts/writer-loss-closure.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-writer-closure-test-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const records={'.ars-writer-loss.json':{schema:1,pid:123,reconciliationRequired:true},'.ars-writer-loss-review.json':{},'.ars-recovery-request.json':{},'.ars-reconciliation-evidence.json':{},'.ars-recovery-review-decision.json':{},'.ars-authenticated-review.json':{}};
 const incidentDigest=hash(JSON.stringify(records['.ars-writer-loss.json']));
 records['.ars-writer-drain.json']={schema:1,kind:'incident-session-drained',pid:123,incidentDigest,poolDrained:true,writerSessionClosed:true,ordinaryShutdownVerified:false,startupAllowed:false,recoveryAllowed:false};
 for(const [n,r] of Object.entries(records))await writeFile(join(root,n),JSON.stringify(r));
 const binding={schema:1,incidentDigest,reviewDigest:hash('{}'),reconciliationDigest:hash('{}'),finalBackupDigest:'b'.repeat(64),releaseDigest:'c'.repeat(64),database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'}};
 const controller=new AbortController(),scope={signal:controller.signal,assertActive:async()=>true};
 return {root,records,binding,scope,controller};
}
test('live entry remains locked before any filesystem changes',async t=>{
 const f=await fixture(t);
 await assert.rejects(closeWriterLossIncident(f.root,f.binding,f.scope,async()=>true,'CLOSE VERIFIED WRITER INCIDENT'),/awaits native/);
 assert.ok(await stat(join(f.root,'.ars-writer-loss.json')));
});
test('disposable closure retains exact evidence and removes hold last',async t=>{
 const f=await fixture(t);
 const result=await rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>true);
 assert.equal(result.operationalReady,false);
 for(const [n,r] of Object.entries(f.records)){
  await assert.rejects(stat(join(f.root,n)),{code:'ENOENT'});
  assert.equal(await readFile(join(f.root,'writer-loss-closed',f.binding.incidentDigest,n),'utf8'),JSON.stringify(r));
 }
 await assert.rejects(stat(join(f.root,'.ars-writer-recovery-pending.json')),{code:'ENOENT'});
});
test('interrupted protected closure retains startup hold and archived originals',async t=>{
 const f=await fixture(t);let checks=0;
 await assert.rejects(rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>{if(++checks===11)f.controller.abort();return true;}));
 assert.ok(await stat(join(f.root,'.ars-writer-recovery-pending.json')));
 assert.equal(await readFile(join(f.root,'writer-loss-closed',f.binding.incidentDigest,'.ars-writer-loss.json'),'utf8'),JSON.stringify(f.records['.ars-writer-loss.json']));
});

test('production-style closure rehearsal retains the global startup hold after archiving',async t=>{
 const f=await fixture(t);
 const result=await rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>true,{retainStartupHold:true});
 assert.equal(result.startupHoldRetained,true);
 assert.equal(result.operationalReady,false);
 assert.ok(await stat(join(f.root,'.ars-writer-recovery-pending.json')));
 assert.ok(await stat(join(f.root,'writer-loss-closed',f.binding.incidentDigest,'closure-decision.json')));
 await assert.rejects(stat(join(f.root,'.ars-writer-loss.json')),{code:'ENOENT'});
});

test('restart preflight never treats missing live incident as recovery authorization',async t=>{
 const f=await fixture(t);
 assert.equal(inspectWriterLossClosure(f.root).state,'no-closure-hold');
 await rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>true,{retainStartupHold:true});
 const report=inspectWriterLossClosure(f.root);
 assert.equal(report.state,'closure-archive-matched');
 assert.equal(report.remainingLiveRecords,0);
 assert.equal(report.startupAllowed,false);
 assert.equal(report.recoveryAllowed,false);
 await writeFile(join(f.root,'.ars-writer-loss.json'),JSON.stringify(f.records['.ars-writer-loss.json']));
 assert.equal(inspectWriterLossClosure(f.root).state,'closure-interrupted');
 await writeFile(join(f.root,'writer-loss-closed',f.binding.incidentDigest,'.ars-writer-loss-review.json'),'{"changed":true}');
 assert.equal(inspectWriterLossClosure(f.root).state,'closure-unavailable-or-invalid');
 assert.ok(await stat(join(f.root,'.ars-writer-recovery-pending.json')));
});
test('partial archive and malformed hold fail closed',async t=>{
 const f=await fixture(t);let checks=0;
 await assert.rejects(rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>{if(++checks===3)f.controller.abort();return true;},{retainStartupHold:true}));
 assert.equal(inspectWriterLossClosure(f.root).state,'closure-interrupted');
 await writeFile(join(f.root,'.ars-writer-recovery-pending.json'),'not-json');
 assert.equal(inspectWriterLossClosure(f.root).state,'closure-unavailable-or-invalid');
});

test('authorized restart rehearsal archives old instance and removes hold only after evidence verification',async t=>{
 const f=await fixture(t),release={project:f.root,version:'1.0.1',digest:f.binding.releaseDigest,serverDigest:'e'.repeat(64)};
 await rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>true,{retainStartupHold:true});
 const old=JSON.stringify({schema:1,pid:123,project:f.root});
 await writeFile(join(f.root,'instance.json'),old);
 const result=await rehearseWriterLossRestart(f.root,f.binding,release,123,f.scope,async()=>true,{instance:true});
 assert.equal(result.state,'restart-authorized');
 assert.equal(result.operationalReady,false);
 const folder=join(f.root,'writer-loss-closed',f.binding.incidentDigest);
 assert.equal(await readFile(join(folder,'previous-instance.json'),'utf8'),old);
 assert.equal(JSON.parse(await readFile(join(folder,'restart-authorization.json'),'utf8')).operationalReady,false);
 await assert.rejects(stat(join(f.root,'instance.json')),{code:'ENOENT'});
 await assert.rejects(stat(join(f.root,'.ars-writer-recovery-pending.json')),{code:'ENOENT'});
});
test('restart authorization remains locked in the live entry',async t=>{
 const f=await fixture(t);
 await assert.rejects(authorizeWriterLossRestart(f.root,f.binding,{},123,f.scope,async()=>true,{},'AUTHORIZE VERIFIED INCIDENT RESTART'),/awaits native/);
});

test('restart result is durable, bound to new PID and never overwrites an earlier acknowledgement',async t=>{
 const f=await fixture(t),release={project:f.root,version:'1.0.1',digest:f.binding.releaseDigest,serverDigest:'e'.repeat(64)};
 await rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>true,{retainStartupHold:true});
 const auth=await rehearseWriterLossRestart(f.root,f.binding,release,123,f.scope,async()=>true);
 const ready={verified:true,pid:456,version:release.version,digest:release.digest};
 await assert.rejects(rehearseWriterLossRestartResult(f.root,auth,{...ready,pid:123},async()=>true));
 await assert.rejects(rehearseWriterLossRestartResult(f.root,auth,ready,async()=>false));
 const result=await rehearseWriterLossRestartResult(f.root,auth,ready,async()=>true);
 assert.equal(result.processId,456);assert.equal(result.readinessObserved,true);
 const retained=await readFile(join(f.root,'writer-loss-closed',f.binding.incidentDigest,'restart-result.json'),'utf8');
 await assert.rejects(rehearseWriterLossRestartResult(f.root,auth,ready,async()=>true));
 assert.equal(await readFile(join(f.root,'writer-loss-closed',f.binding.incidentDigest,'restart-result.json'),'utf8'),retained);
});

test('restart authorization retains independent pending marker across power loss',async t=>{
 const f=await fixture(t),release={project:f.root,version:'1.0.1',digest:f.binding.releaseDigest,serverDigest:'e'.repeat(64)};
 assert.equal(inspectInterruptedWriterRestart(f.root).state,'no-restart-pending');
 await rehearseWriterLossClosure(f.root,f.binding,f.scope,async()=>true,{retainStartupHold:true});
 const auth=await rehearseWriterLossRestart(f.root,f.binding,release,123,f.scope,async()=>true);
 const marker=join(f.root,'.ars-writer-restart-pending.json');
 assert.ok(await stat(marker));
 const report=inspectInterruptedWriterRestart(f.root);
 assert.equal(report.state,'restart-pending-review');
 assert.equal(report.startupAllowed,false);
 assert.equal(report.recoveryAllowed,false);
 const ready={verified:true,pid:456,version:release.version,digest:release.digest};
 await assert.rejects(rehearseWriterLossRestartResult(f.root,auth,{...ready,pid:123},async()=>true));
 assert.ok(await stat(marker));
 const original=await readFile(marker,'utf8');
 await rehearseWriterLossRestartResult(f.root,auth,ready,async()=>true);
 await assert.rejects(stat(marker),{code:'ENOENT'});
 await writeFile(marker,original);
 assert.equal(inspectInterruptedWriterRestart(f.root).state,'restart-acknowledgement-interrupted');
 await writeFile(marker,'not-json');
 assert.equal(inspectInterruptedWriterRestart(f.root).state,'restart-pending-invalid');
});

// Only a private module copy trusts this ephemeral test signer.
import {generateKeyPairSync,sign,constants,randomUUID} from 'node:crypto';
import {copyFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {makeSupportRequest,supportRequestDigest,supportApprovalPayload} from '../scripts/writer-loss-support-approval.mjs';
const signer=generateKeyPairSync('rsa',{modulusLength:3072});
async function supportFixture(t) {
 const f=await fixture(t),b=f.binding;
 for(const name of ['.ars-recovery-review-decision.json','.ars-authenticated-review.json'])await rm(join(f.root,name));
 const request=makeSupportRequest({incidentDigest:b.incidentDigest,evidenceDigest:b.reconciliationDigest,
  archiveSha256:hash('backup'),backupInventoryDigest:b.finalBackupDigest,releaseDigest:b.releaseDigest,
  database:b.database,operator:{id:'local-test',revisionDigest:hash('revision')}});
 const response={schema:1,kind:'rs-nextward-recovery-review-approval',requestId:request.requestId,
  requestDigest:supportRequestDigest(request),decision:'approve-independent-review',reviewReference:'fixture',
  issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
 response.signature=sign('sha256',supportApprovalPayload(response),{key:signer.privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const record={schema:1,kind:'signed-support-closure-review',incidentDigest:b.incidentDigest,evidenceDigest:b.reconciliationDigest,
  request,response,signatureReviewDigest:hash(JSON.stringify([response.requestDigest,response.signature])),
  recordedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false,accountingVerified:false};
 b.reviewMode='signed-support';
 b.reviewDigest=hash(JSON.stringify(record));
 await writeFile(join(f.root,'.ars-support-review.json'),JSON.stringify(record),{flag:'wx'});
 const modules=join(f.root,'modules');
 await mkdir(modules);
 for(const file of ['writer-loss-closure.mjs','writer-loss-closure-policy.mjs','writer-loss-support-approval.mjs','windows-live-idle-publication-scope.mjs']){
  await copyFile(new URL('../scripts/'+file,import.meta.url),join(modules,file));
 }
 const pem=signer.publicKey.export({type:'spki',format:'pem'}),pin=hash(signer.publicKey.export({type:'spki',format:'der'}));
 await writeFile(join(modules,'writer-loss-support-trust.mjs'),'export const supportRecoveryPublicKey='+JSON.stringify(pem)+',supportRecoveryKeyFingerprint='+JSON.stringify(pin)+';',{flag:'wx'});
 const engine=await import(pathToFileURL(join(modules,'writer-loss-closure.mjs')).href);
 return {...f,engine,record};
}
test('signed review must match the configured signer and release before writing a hold',async t=>{
 const {root,binding,scope,engine}=await supportFixture(t);
 await assert.rejects(rehearseWriterLossClosure(root,binding,scope,async()=>true),/Signed support/);
 await assert.rejects(engine.rehearseWriterLossClosure(root,{...binding,releaseDigest:hash('other')},scope,async()=>true),/Signed support/);
 await assert.rejects(stat(join(root,'.ars-writer-recovery-pending.json')),{code:'ENOENT'});
 assert.ok(await stat(join(root,'.ars-writer-loss.json')));
});
test('approval expiring during archival leaves all live incident records intact',async t=>{
 const {root,binding,scope,engine,record}=await supportFixture(t);
 t.mock.timers.enable({apis:['Date'],now:Date.parse(record.recordedAt)});
 await assert.rejects(engine.rehearseWriterLossClosure(root,binding,scope,async(_b,_s,phase)=>{
  if(phase==='before-removal')t.mock.timers.tick(61000);
  return true;
 },{retainStartupHold:true}),/Signed support/);
 for(const name of ['.ars-writer-loss.json','.ars-writer-drain.json','.ars-support-review.json','.ars-writer-recovery-pending.json'])assert.ok(await stat(join(root,name)));
 assert.equal(engine.inspectWriterLossClosure(root).state,'closure-interrupted');
});
test('completed signed closure survives expiry and allows retry after wrong review reference',async t=>{
 const {root,binding,scope,engine,record}=await supportFixture(t);
 t.mock.timers.enable({apis:['Date'],now:Date.parse(record.recordedAt)});
 const closed=await engine.rehearseWriterLossClosure(root,binding,scope,async()=>true,{retainStartupHold:true});
 assert.equal(closed.startupHoldRetained,true);
 t.mock.timers.tick(61000);
 assert.equal(engine.inspectWriterLossClosure(root).state,'closure-archive-matched');
 assert.equal(inspectWriterLossClosure(root).state,'closure-unavailable-or-invalid');
 const folder=join(root,'writer-loss-closed',binding.incidentDigest);
 const evidence=join(root,'writer-loss-evidence',binding.incidentDigest);
 await mkdir(evidence,{recursive:true});
 const name='protected-review-'+randomUUID()+'.json';
 const raw=JSON.stringify({closureBinding:binding});
 await writeFile(join(evidence,name),raw);
 const old=JSON.stringify({schema:1,pid:123,project:root});
 await writeFile(join(root,'instance.json'),old);
 const release={project:root,version:'1.0.53',digest:binding.releaseDigest,serverDigest:hash('server')};
 const attempt=digest=>engine.rehearseWriterLossRestart(root,binding,release,123,scope,async()=>true,{instance:true,protectedReview:{name,digest}});
 await assert.rejects(attempt(hash('wrong')),/Review observation changed/);
 for(const file of ['previous-instance.json','restart-authorization.json'])await assert.rejects(stat(join(folder,file)),{code:'ENOENT'});
 assert.equal(await readFile(join(root,'instance.json'),'utf8'),old);
 assert.equal((await attempt(hash(raw))).state,'restart-authorized');
 assert.equal(await readFile(join(folder,'previous-instance.json'),'utf8'),old);
 assert.equal(engine.inspectInterruptedWriterRestart(root).state,'restart-pending-review');
});
