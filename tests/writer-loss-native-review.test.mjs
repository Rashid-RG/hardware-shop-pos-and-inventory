import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('native administrator review holds real platform mutex and verifies incident-specific shutdown',()=>{
 const review=read('writer-loss-approval-workflow.mjs'),handoff=read('writer-loss-authenticated-handoff.mjs');
 assert.match(review,/return native\.withMutex\(async\(\)=>/);
 assert.match(review,/OBSERVE PROTECTED RECOVERY',native/);
 assert.match(handoff,/await native\.assertIncidentStopped\(incident\)/);
 assert.match(handoff,/await checkNative\(\);await fence\.assertActive\(\)/);
 assert.match(read('windows-installed-update-native.ps1'),/function Assert-NativeIncidentStopped/);
 assert.match(read('mint/installed-update-native.py'),/ExecMainStatus.*!="23"/);
 assert.match(read('mint/incident-admin-review.py'),/pass_fds=fds/);
 assert.match(read('writer-loss-closure-policy.mjs'),/writerLossClosureEnabled=false/);
});
test('Windows recovery window opens after releasing the launcher mutex',()=>{
 const s=read('start-local.ps1'),a=s.indexOf('# The modal recovery center'),b=s.indexOf("'show-windows-recovery-center.ps1'",a);
 assert.ok(a>=0&&b>a);assert.match(s.slice(a,b),/\$launchMutex\.ReleaseMutex\(\)/);
});

test('closure execution is wired inside protected review and retains the restart hold',()=>{
 const handoff=read('writer-loss-authenticated-handoff.mjs'),review=read('writer-loss-approval-workflow.mjs'),closure=read('writer-loss-closure.mjs');
 assert.match(review,/closing&&!writerLossClosureEnabled/);
 assert.match(handoff,/await closeWriterLossIncident\(root,closureBinding,scope,assertClosure/);
 assert.match(handoff,/phase==='before-removal'\|\|phase==='after-removal'/);
 assert.match(closure,/await check\('after-removal'\)/);
 assert.match(closure,/retainStartupHold=true/);
 assert.match(read('windows-installed-update-native.ps1'),/Archived process evidence differs/);
 assert.match(read('mint/installed-update-native.py'),/Archived process evidence differs/);
});
