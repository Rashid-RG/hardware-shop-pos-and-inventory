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

test('recovery uses incident-specific stopped proof, not ordinary service stop',()=>{
 const mint=read('mint/installed-update-native.py');
 assert.match(mint,/def assert_recovery_stopped/);
 assert.match(mint,/elif args.action=="assert-stopped":\s+stopped\(\)/);
 assert.match(mint,/def assert_recovery_stopped[\s\S]*?ExecMainStatus.*!="23"/);
 assert.match(read('writer-loss-startup-coordinator.mjs'),/native\.assertRecoveryStopped\(authorization\)/);
 assert.match(read('writer-loss-operational-preparation.mjs'),/native\.assertRecoveryStopped\(authorization\)/);
});
test('normal Windows launcher routes permanent incident evidence before release resolution',()=>{
 const s=read('start-local.ps1');
 assert.ok(s.indexOf('$recoveryEntries=@()')<s.indexOf("'resolve-installed-operational-release.mjs'"));
 assert.match(s,/writer-loss-cold-launch-check\.mjs/);
 // Recovery-authorized readiness launches must stay windowless. Ordinary
 // fresh startup must additionally require the previous desktop to retire.
 assert.match(s,/if \(-not \$RecoveryAuthorizationDigest\) \{Open-ArsDesktopWindow \$process\.Id \$record\.startedUtc -RequireNewWindow\}/);
 const freshCalls=s.match(/Open-ArsDesktopWindow \$process\.Id \$record\.startedUtc[^\r\n]*/g);
 assert.equal(freshCalls?.length,1,'Fresh server must not have another unguarded desktop launch path');
 const desktop=read('windows-desktop-window.ps1');
 assert.match(desktop,/if \(\$RequireNewWindow\) \{[\s\S]*?\$windowMutex\.WaitOne\(10000\)[\s\S]*?if \(-not \$owned\) \{throw/);
 assert.match(read('mint/startup_guard.py'),/writer-loss-cold-launch-check\.mjs/);
});
