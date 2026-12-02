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
