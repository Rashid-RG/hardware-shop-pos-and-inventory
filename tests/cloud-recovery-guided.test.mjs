import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {prepareGuidedCloudRecovery} from '../scripts/cloud-recovery-guided.mjs';
const stem='ars-fixture-v2-with-uploads',id='12345678-1234-4123-8123-123456789abc',drillId='12345678-1234-4123-8123-123456789abd';
function fixture(){
 const events=[];let allowed=true;
 const copy={stem,id,restored:false,verifiedAt:'2026-12-01T00:00:00Z'},drill={success:true,drillId,isolation:'separate-postgres-instance',operationalRecoveryAuthorized:false};
 const args={stem,stillAllowed:()=>allowed,async download(s){events.push('download');assert.equal(s,stem);return copy;},async testCopy(c){events.push('test');assert.equal(c.id,id);return drill;},async readReceipt(c,d){events.push('receipt');assert.equal(c.id,id);assert.equal(d,drillId);return {stem,copyId:id,drillId,restoreTestPassed:true,operationalRecoveryAuthorized:false};},async observeTarget(){events.push('observe');return {products:'4'};},describeReview(r,c){events.push('review');assert.equal(r.copyId,id);assert.equal(c.products,'4');return {drillId,handoffEvidenceReady:true,existingCoreRecords:true,operationalRecoveryAuthorized:false};}};
 return {args,events,copy,drill,stop(){allowed=false;}};
}
test('one guided operation pins the selected copy and rereads durable isolated evidence before reviewing target',async()=>{
 const f=fixture(),r=await prepareGuidedCloudRecovery(f.args);
 assert.equal(r.state,'review-complete');assert.equal(r.operationalRecoveryAuthorized,false);assert.equal(r.review.existingCoreRecords,true);
 assert.equal(r.copy.id,id);assert.equal(r.drill.drillId,drillId);
 assert.deepEqual(f.events,['download','test','receipt','observe','review']);
});
test('failed isolated verification retains the downloaded copy and never reviews or activates live data',async()=>{
 const f=fixture();f.args.testCopy=async()=>{throw Error('fixture failure');};
 const r=await prepareGuidedCloudRecovery(f.args);
 assert.equal(r.state,'incomplete');assert.equal(r.failedStage,'isolated-test');assert.equal(r.copy.id,id);assert.equal(r.drill,null);assert.equal(r.operationalRecoveryAuthorized,false);
 assert.deepEqual(f.events,['download']);
});
test('mismatched archive, unverified isolation or stale receipt cannot advance',async()=>{
 for(const [stage,patch] of [['download',async()=>({stem:'ars-other-with-uploads',id,restored:false,verifiedAt:'2026-12-01T00:00:00Z'})],['testCopy',async()=>({success:true,drillId,isolation:'live',operationalRecoveryAuthorized:false})],['readReceipt',async()=>({stem,copyId:'other',drillId,restoreTestPassed:true,operationalRecoveryAuthorized:false})]]){
  const f=fixture();f.args[stage]=patch;const r=await prepareGuidedCloudRecovery(f.args);
  assert.equal(r.state,'incomplete');assert.equal(r.operationalRecoveryAuthorized,false);assert.ok(!f.events.includes('observe'));
 }
});
test('protection changes stop the operation between stages without dropping retained evidence',async()=>{
 const f=fixture(),download=f.args.download;
 f.args.download=async s=>{const copy=await download(s);f.stop();return copy;};
 const r=await prepareGuidedCloudRecovery(f.args);
 assert.equal(r.state,'incomplete');assert.equal(r.copy.id,id);assert.deepEqual(f.events,['download']);
 const g=fixture();g.args.observeTarget=async()=>{g.stop();return {products:'4'};};
 const result=await prepareGuidedCloudRecovery(g.args);
 assert.equal(result.state,'incomplete');assert.equal(result.drill.drillId,drillId);assert.equal(result.operationalRecoveryAuthorized,false);assert.ok(!g.events.includes('review'));
});
test('guided route preserves trust confirmation and local administrator guard, and UI pins displayed backup',async()=>{
 const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
 const server=await read('server.ts'),route=server.split("app.post('/api/backup/cloud-recovery-prepare'")[1].split("app.post('/api/backup/cloud-recovery-download'")[0];
 assert.match(route,/requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner/);
 assert.match(route,/trustedBackupConfirmed!==true/);
 assert.match(route,/manualBackupRunning=true/);
 assert.match(route,/finally\{manualBackupRunning=false;\}/);
 assert.match(route,/testDownloadedCloudRecovery/);
 assert.match(route,/readCloudDrillReceipt/);
 const ui=await read('src/components/CloudRecoveryDownloadPanel.tsx');
 assert.match(ui,/onGuidedPrepare\(latest.stem\)/);
 assert.match(ui,/onGuidedPrepare\(selected\)/);
});
