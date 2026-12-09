import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectRetainedCloudReadinessAttempt} from '../scripts/cloud-recovery-readiness-resume.mjs';
const recoveryId='12345678-1234-4123-8123-123456789abc',terminalDigest='a'.repeat(64),revision='b'.repeat(64);
const expected={recoveryId,terminalDigest};
function entry(overrides={}){
 const record={schema:1,kind:'windows-cloud-protected-startup',recoveryId,revision,terminalDigest,role:'candidate',activationAllowed:false,businessTrafficAllowed:false,operationalReady:false,...overrides};
 return {name:'cloud-startup-attempt-'+record.revision+'.json',record};
}
test('unique prior attempt is selected for full evidence review; other terminal attempts are not reused',()=>{
 assert.equal(selectRetainedCloudReadinessAttempt([],expected),null);
 const older=entry({revision:'c'.repeat(64),terminalDigest:'d'.repeat(64)});
 assert.equal(selectRetainedCloudReadinessAttempt([older],expected),null);
 assert.equal(selectRetainedCloudReadinessAttempt([older,entry()],expected),revision);
});
test('ambiguous or malformed retained attempts never authorize another launch',()=>{
 for(const entries of [[entry(),entry({revision:'c'.repeat(64)})],[entry(),entry()],[entry({recoveryId:'other'})],[entry({activationAllowed:true})],[entry({businessTrafficAllowed:true})],[entry({operationalReady:true})],[entry({terminalDigest:'invalid'})],[{...entry(),name:'bad.json'}],[null]]){
  assert.throws(()=>selectRetainedCloudReadinessAttempt(entries,expected));
 }
});
test('native coordinator reuses original stopped evidence before opening another readiness admission',()=>{
 const s=readFileSync(new URL('../scripts/windows-cloud-protected-selection.mjs',import.meta.url),'utf8');
 const begin=s.indexOf('const assertResumeProtected='),end=s.indexOf('const tested=await verifySelected(selection.selection);');
 assert.ok(begin>=0&&end>begin);
 const body=s.slice(begin,end);
 assert.match(body,/scope.assertActive\(\)===true&&await assertNativeStopped\(\)===true/);
 assert.match(body,/selectRetainedCloudReadinessAttempt/);
 assert.match(body,/readBoundFile\(join\(folder,name\),65536\).equals\(raw\)/);
 assert.match(body,/inspectCloudCutoverJournal\(folder,scope.holdDigest\),terminal/);
 assert.match(body,/if\(revision\)\{\s*(?:\/\/[^\n]*\n\s*)*const readiness=await complete\(\{revision\}\);/);
 assert.doesNotMatch(body,/verifySelected\(|withReadinessAdmission\(/);
 assert.match(s,/await assertPriorCloudProcessesExited\(\{folder,recoveryId,assertProtected\}\)/);
 assert.match(s,/await inspectCompletedCloudReadiness/);
});
