import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWriterRecoveryStartupPreflight} from '../scripts/writer-loss-startup-coordinator.mjs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('live startup coordinator remains disabled before accessing native host',async()=>{
 await assert.rejects(runWriterRecoveryStartupPreflight(),/awaits native/);
});
test('protected startup is private, retains spawn, observes exit and reclaims before receipt',()=>{
 const s=read('writer-loss-startup-coordinator.mjs'),transport=read('installed-protected-process.mjs');
 for(const marker of ['retainWriterRecoveryStartupAttempt','retainRecoveryStartupSpawn','scope.transferToChild','scope.allowChildInitialization','child.incidentReady()','child.stop(child.binding)','scope.reclaimAfterStop()','const receipt=await retainRecoveryStartupPreflight']){
  assert.ok(s.includes(marker),marker);
 }
 assert.ok(s.indexOf('child.incidentReady()')<s.indexOf('scope.reclaimAfterStop()'));
 assert.ok(s.indexOf('scope.reclaimAfterStop()')<s.indexOf('const receipt=await retainRecoveryStartupPreflight'));
 assert.match(transport,/matching\(m,'incident-preflight-ready'\)\|\|m.token!==token/);
 assert.match(transport,/Incident preflight cannot certify operational readiness/);
 assert.match(read('writer-loss-approval-workflow.mjs'),/await runWriterRecoveryStartupPreflight\(\{loc,native,authorization:observation\}\)/);
});
