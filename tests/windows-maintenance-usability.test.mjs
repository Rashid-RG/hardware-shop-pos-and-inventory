import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createMutationAdmissionTracker,bindAdmittedDesktopResponse} from '../scripts/mutation-admission-evidence.mjs';
import {EventEmitter} from 'node:events';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Windows maintenance and recovery share a scrollable, screen-bounded viewport',()=>{
 const helper=read('scripts/windows-maintenance-viewport.ps1');
 assert.match(helper,/AutoScroll=\$true/);
 assert.match(helper,/WorkingArea/);
 assert.match(helper,/MaximumSize/);
 for(const p of ['scripts/show-windows-recovery-center.ps1','scripts/windows-maintenance-center.ps1']){
  const source=read(p);
  assert.match(source,/Enable-ArsMaintenanceViewport \$form/);
 }
 const recovery=read('scripts/show-windows-recovery-center.ps1');
 assert.match(recovery,/\$status\.ReadOnly=\$true/);
 assert.match(recovery,/\$status\.ScrollBars='Vertical'/);
 assert.match(recovery,/stop-local\.ps1'\) -IncidentReview/);
});
test('diagnostic GETs do not mark the desktop session checkpoint as a failed business operation',()=>{
 const server=read('server.ts');
 const guard=server.indexOf("if(req.method==='GET' && (req.path==='/health'||req.path==='/ready'))return next();");
 const enter=server.indexOf('bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity)',guard);
 assert.ok(guard>=0&&enter>guard);
 const pause=server.indexOf('if(writerHeartbeatRetrying && !interruptedWriteRequiresReview)',guard);
 assert.ok(pause>guard&&pause<enter);
 assert.match(server,/if\s*\(!databaseWriteHealthy \|\| interruptedWriteRequiresReview \|\| !singleWriterLease\)/);
 // Preserve the original fail-closed invariant for every admitted or
 // unclassified request; only proven pre-admission cancellation is exempt.
 const admission=read('scripts/mutation-admission-evidence.mjs');
 assert.match(admission,/response\.once\('close',\(\)=>\{\s*if\(!response\.writableFinished\)tracker\.onInterruptedResponse\(response,confirmed=>\{\s*if\(confirmed\)finish\(true\);else settle\(false\);/);
 assert.match(admission,/const ok=tracker\.responseSettled\(response,finished\);/);
 assert.match(admission,/finish\(ok,ok\?undefined:desktopRequestFailureEvidence\(response,finished\)\);/);
 const finalGate=server.lastIndexOf("if (req.method==='GET' && (req.path==='/health'||req.path==='/ready')) return next();",enter);
 assert.ok(finalGate>guard&&finalGate<enter);
 const queued=server.indexOf('mutationAdmission.queued(res)',enter);
 const admitted=server.indexOf('mutationAdmission.admitted(res)',queued);
 const bound=server.indexOf('bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity)',queued);
 assert.ok(queued>enter&&bound>queued&&admitted>bound);
 const tracker=createMutationAdmissionTracker();
 for(const statusCode of [200,400,503]){
  const unknown={statusCode},admitted={statusCode},queued={statusCode},refused={statusCode};
  tracker.queued(admitted);tracker.admitted(admitted);
  tracker.queued(queued);
  tracker.queued(refused);tracker.refused(refused);
  assert.equal(tracker.responseSettled(unknown,false),false);
  assert.equal(tracker.responseSettled(admitted,false),false);
  assert.equal(tracker.responseSettled(queued,false),true);
  assert.equal(tracker.responseSettled(refused,false),true);
  // Exercise the actual relocated response lifecycle for each state.
  for(const state of ['unknown','admitted','queued','refused']){
   const response=Object.assign(new EventEmitter(),{statusCode,writableFinished:false,req:{method:'POST',route:{path:'/api/checkout'}}});
   if(state!=='unknown')tracker.queued(response);
   if(state==='admitted')tracker.admitted(response);
   if(state==='refused')tracker.refused(response);
   const settled=[];
   bindAdmittedDesktopResponse(response,tracker,()=>(ok,evidence)=>settled.push({ok,evidence}));
   response.emit('close');
   const safe=state==='queued'||state==='refused';
   assert.deepEqual(settled,[{ok:safe,evidence:safe?undefined:{method:'POST',route:'/api/checkout',finished:false,statusCode}}]);
  }
 }

});

test('Recovery Center handles unfinished publication before ordinary offline incident review',()=>{
 const status=read('scripts/writer-loss-closure-status.mjs');
 assert.match(status,/assertNoUnsettledIdlePublication\(root\)/);
 assert.match(status,/state:'idle-publication-unsettled',startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false/);
 const recovery=read('scripts/show-windows-recovery-center.ps1');
 const diagnostic=recovery.slice(recovery.indexOf('$refresh.Add_Click({'));
 const branch=diagnostic.indexOf("$closure.state -ceq 'idle-publication-unsettled'");
 const preflight=diagnostic.indexOf("$diagnosticStage='offline-preflight'");
 assert.ok(branch>=0&&preflight>branch);
 assert.match(diagnostic.slice(branch,branch+650),/Repeating shutdown, reinstalling or restoring a backup will not complete this verification/);
});

test('declining a retained backup returns to maintenance without launching another backup',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const start=source.indexOf('if ($matched.Count -gt 0) {');
 const end=source.indexOf("if ($action -ceq 'cancel-preparation')",start);
 assert.ok(start>=0&&end>start);
 const branch=source.slice(start,end);
 assert.match(branch,/if \(-not \(Show-ArsSetupPage 'Continue protected preparation'[^\n]+\)\) \{continue\}/);
 const cancel=branch.indexOf('{continue}');
 const activation=branch.indexOf('show-windows-activation-review.ps1');
 const fallback=branch.indexOf('} else {',activation);
 const backup=branch.indexOf('show-windows-final-backup.ps1');
 assert.ok(cancel>=0&&activation>cancel&&fallback>activation&&backup>fallback);
});
test('direct Maintenance Center navigation matches recovery guidance',()=>{
 const host=read('scripts/windows-desktop-host.cs');
 const layout=host.slice(host.indexOf('view.Dock = DockStyle.Fill;'),host.indexOf('if (!popup) Shown +='));
 assert.match(layout,/menu\.Items\.Add\(maintenance\)/);
 assert.doesNotMatch(layout,/help\.DropDownItems\.Add\(maintenance\)/);
 const app=read('src/App.tsx');
 assert.equal(app.match(/Open Maintenance Center for recovery details/g)?.length,2);
 assert.doesNotMatch(app,/Open Maintenance Center → Database Recovery Center/);
 assert.match(app,/Open Maintenance Center for recovery/);
 assert.doesNotMatch(app,/Open Help & maintenance/);
});

test('maintenance diagnostics suppress readiness probing during retained update holds',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const summary=source.slice(source.indexOf('function Get-ArsMaintenanceSummary {'),source.indexOf('function Show-ArsMaintenanceMenu'));
 const hold=summary.indexOf("foreach ($name in @('maintenance.json','maintenance-shutdown.json','installed-update-pending.json'");
 const probe=summary.indexOf('if (-not $held -and -not $interruption)');
 assert.ok(hold>=0&&probe>hold);
 assert.match(summary.slice(hold,probe),/\$held=\$true/);
 assert.match(summary.slice(probe),/http:\/\/127\.0\.0\.1:3000\/api\/ready/);
 assert.match(summary,/if \(\$ready\) \{'Endpoint reports ready'\} else \{'Not confirmed'\}/);
});

test('combined repair reopening approval retains all restart protection gates',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const start=source.indexOf('The completed repair matches the selected application. Prepare the verified restart archive, then reopen billing');
 const end=source.indexOf('Invoke-ArsProtectedRepairAction $folder',start);
 assert.ok(start>=0&&end>start);
 const branch=source.slice(start,end);
 const prepare=branch.indexOf("'prepare-restart'");
 const archive=branch.indexOf('$prepared.archiveVerified -ne $true');
 const policy=branch.indexOf('if (-not $policy.enabled)');
 const finalize=branch.indexOf("'finalize-restart'");
 const closure=branch.indexOf("$closed.status -cne 'restart-authorized'");
 const launch=branch.indexOf("'start-local.ps1'");
 assert.ok(prepare>=0&&archive>prepare&&policy>archive&&finalize>policy&&closure>finalize&&launch>closure);
 assert.match(branch,/\$prepared\.selectedDigest -cne \$review\.selectedDigest/);
 assert.match(branch,/\$closed\.digest -cne \$prepared\.selectedDigest/);
 assert.equal((branch.match(/'YesNo'/g)||[]).length,1);
});

test('installed update recovery combines diagnosis with explicit default-decline approval',()=>{
 const review=read('scripts/show-windows-installed-recovery-review.ps1');
 const action=review.slice(review.indexOf("if ($report.state -cin @("));
 assert.match(action,/\$report\.id -is \[string\] -and \$report\.id -cmatch '\^\[a-f0-9\]\{32\}\$'\) \{/);
 const dispatch=action.indexOf('-RecoveryId $report.id -ReviewState $report.state');
 const fallback=action.indexOf('} else {');
 assert.ok(dispatch>=0&&fallback>dispatch);
 assert.doesNotMatch(action.slice(0,fallback),/MessageBox/);
 const recovery=read('scripts/show-windows-installed-recovery.ps1');
 const capability=recovery.indexOf('$cap.installationEnabled -ne $true');
 const approval=recovery.indexOf("Show($question,$title,'YesNo','Question','Button2')");
 const launch=recovery.indexOf('[Diagnostics.Process]::Start($info)');
 assert.ok(capability>=0&&approval>capability&&launch>approval);
 assert.match(recovery,/Show\(\$question,\$title,'YesNo','Question','Button2'\) -ne 'Yes'\) \{return\}/);
 assert.match(recovery,/--confirmation "RECOVER VERIFIED UPDATE"/);
 assert.match(recovery,/\$final\.operationalReady -eq \$true/);
});

test('recovery center defaults to guided presentation and exposes only existing recommended actions',()=>{
 const s=read('scripts/show-windows-recovery-center.ps1');
 const start=s.indexOf('function Update-ArsRecoveryPresentation');
 const end=s.indexOf('$refresh.Add_Click({',start);
 assert.ok(start>0&&end>start);
 const presentation=s.slice(start,end);
 assert.match(presentation,/\$button.Visible=\$advancedRecovery.Checked/);
 assert.match(presentation,/\$recoveryActions.Contains\(\$script:recommendedRecoveryAction\)/);
 assert.match(presentation,/\$button.Visible=\$true/);
 assert.doesNotMatch(presentation,/PerformClick|Start-Process|writer-loss-approval-workflow|Read-ArsIncidentReviewNotes/);
 assert.match(s,/Set-ArsRecoveryRecommendation 'drain'/);
 assert.match(s,/Set-ArsRecoveryRecommendation 'freshBackup'/);
 assert.match(s,/Set-ArsRecoveryRecommendation 'approval'/);
 assert.match(s,/Set-ArsRecoveryRecommendation 'verifyReview'/);
 assert.match(s,/All five findings are required/);
 assert.match(s,/External evidence and operator approval remain required/);
 assert.match(s,/\$status.SelectionStart=0;\$status.ScrollToCaret\(\)/);
});

test('guided recovery advances only after existing backup and review receipts validate',()=>{
 const s=read('scripts/show-windows-recovery-center.ps1');
 const backup=s.slice(s.indexOf('$freshBackup.Add_Click({'),s.indexOf('$continuationImport=New-Object'));
 const review=s.slice(s.indexOf('$review.Add_Click({'),s.indexOf('$verifyReview=New-Object'));
 assert.ok(backup.indexOf("$result.state -cne 'fresh-incident-backup-verified'")<backup.indexOf("Set-ArsRecoveryRecommendation 'review'"));
 assert.ok(review.indexOf('$result.reviewRecorded -ne $true')<review.indexOf("Set-ArsRecoveryRecommendation 'verifyReview'"));
 assert.match(review,/Read-ArsIncidentReviewNotes/);
 assert.match(review,/Retain these actual review findings/);
 assert.doesNotMatch(backup,/PerformClick/);
 assert.doesNotMatch(review,/PerformClick/);
});

test('maintenance home provides a plain-language status and read-only refresh without automatic repair',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const menu=source.slice(source.indexOf('function Show-ArsMaintenanceMenu'),source.indexOf("$maintenanceStage='checking installation'"));
 assert.match(source,/No repair is recommended by this check/);
 assert.match(menu,/\$refreshStatus.Add_Click\(\$updateStatus\)/);
 const refresh=menu.slice(menu.indexOf('$updateStatus={'),menu.indexOf('$form.Add_Shown($updateStatus)'));
 assert.match(refresh,/Get-ArsMaintenanceSummary/);
 assert.doesNotMatch(refresh,/Start-Process|Stop-Ars|PerformClick|Remove-Item/);
});
test('recovery method uses a single named choice while protected authorization remains explicit',()=>{
 const s=read('scripts/show-windows-recovery-center.ps1');
 const chooser=s.slice(s.indexOf('function Select-ArsReviewMethod'),s.indexOf('$approval.Add_Click({'));
 assert.match(chooser,/id='admin'/);assert.match(chooser,/id='request'/);assert.match(chooser,/id='import'/);
 assert.match(chooser,/\$dialog.ActiveControl=\$cancel/);
 assert.doesNotMatch(chooser,/AcceptButton|PerformClick|writer-loss-approval-workflow/);
 const approval=s.slice(s.indexOf('$approval.Add_Click({'),s.indexOf('function Invoke-ArsIdleRecoveryPreparation'));
 assert.ok(approval.indexOf('INSPECT REVIEW APPROVAL')<approval.indexOf('Select-ArsReviewMethod $form'));
 assert.match(approval,/Read-ArsReviewCredentials -SupportRequest/);
 assert.match(approval,/\$choice -ceq 'import'/);
 assert.match(approval,/CLOSE SIGNED SUPPORT INCIDENT/);
 assert.match(approval,/CLOSE VERIFIED WRITER INCIDENT/);
 assert.match(approval,/Independent incident review','YesNo','Question'/);
 assert.equal((approval.match(/Final recovery confirmation/g)||[]).length,2);
 assert.doesNotMatch(approval,/YesNoCancel/);
});

test('cloud staging follows explicit consent, graceful shutdown and exact request revalidation',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const start=source.indexOf("if ($action -ceq 'cloud-request-review')");
 const end=source.indexOf("if ($action -ceq 'database-recovery')",start);
 assert.ok(start>=0&&end>start);
 const branch=source.slice(start,end);
 const approval=branch.indexOf("Show($question,$title,'YesNo','Question','Button2')");
 const shutdown=branch.indexOf('Stop-ArsInstalledLifecycle $binding');
 const proof=branch.indexOf('Assert-ArsPreActivationCancellation $binding',shutdown);
 const review=branch.indexOf('$again=@(& $node $entry $request.requestId)',proof);
 const digest=branch.indexOf('$current.requestDigest -cne $request.requestDigest',review);
 const stage=branch.indexOf("'STAGE VERIFIED CLOUD CANDIDATE'",digest);
 assert.ok(approval>=0&&shutdown>approval&&proof>shutdown&&review>proof&&digest>review&&stage>digest);
 assert.match(branch,/-RequestId \$request\.requestId -RequestDigest \$request\.requestDigest/);
 assert.match(branch,/Unrelated maintenance evidence blocks cloud shutdown/);
 assert.doesNotMatch(branch,/Stop-Process|Remove-Item|Start-ArsInstalledLifecycle/);
 const lifecycle=source.slice(source.indexOf('function Get-ArsCloudShutdownBinding'),source.indexOf('# Present managed folders only.'));
 assert.match(lifecycle,/installed-selected-release\.json/);
 assert.match(lifecycle,/installed-operational-release\.json/);
 assert.match(lifecycle,/Get-FileHash -LiteralPath \$server -Algorithm SHA256/);
});

test('cloud recovery production policy blocks shutdown and activation until enabled',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const start=source.indexOf("if ($action -ceq 'cloud-request-review')");
 const end=source.indexOf("if ($action -ceq 'database-recovery')",start);
 assert.ok(start>=0&&end>start);
 const branch=source.slice(start,end);
 const gate=branch.indexOf('if (-not $policy.enabled)');
 const confirm=branch.indexOf("Show($question,$title,'YesNo','Question','Button2')");
 const shutdown=branch.indexOf('Stop-ArsInstalledLifecycle $binding');
 const staged=branch.indexOf('$handoff.maintenanceRequestDigest -cne $request.requestDigest');
 const activate=branch.indexOf("'select' 'SELECT VERIFIED CLOUD CANDIDATE'");
 const ready=branch.indexOf('$final.operationalReady -isnot [bool]');
 assert.ok(gate>=0&&confirm>gate&&shutdown>confirm&&staged>shutdown&&activate>staged&&ready>activate);
 assert.match(branch.slice(gate,confirm),/continue/);
 assert.match(branch,/\$final\.protectedReadinessVerified -isnot \[bool\]/);
 assert.match(branch,/\$final\.recoveryId -cne \$recoveryId/);
});

test('compact maintenance home preserves every explicit action and isolates technical diagnostics',()=>{
 const s=read('scripts/windows-maintenance-center.ps1');
 const menu=s.slice(s.indexOf('function Show-ArsMaintenanceMenu('),s.indexOf("$maintenanceStage='checking installation'"));
 assert.match(menu,/\$form\.ClientSize=New-Object Drawing\.Size\(660,470\)/);
 assert.match(menu,/\$control\.SetBounds\(26,69,426,37\)/);
 assert.match(menu,/\$refreshStatus\.SetBounds\(480,69,132,34\)/);
 assert.match(menu,/\$quickActionsTab\.Text='Quick actions'/);
 assert.match(menu,/\$advancedPanel\.Text='Advanced tools'/);
 assert.match(menu,/\$details\.Text='Diagnostics'/);
 assert.match(menu,/\$advancedPanel\.AutoScroll=\$true/);
 assert.match(menu,/\$summary\.ReadOnly=\$true;\$summary\.ScrollBars='Vertical'/);
 assert.match(menu,/\$summary\.Dock='Fill'/);
 assert.match(menu,/\$details\.Controls\.Add\(\$summary\)/);
 const ready=menu.indexOf("if ($first -ceq 'POS is responding and the database reports ready. No repair is recommended by this check.')");
 assert.ok(ready>=0&&menu.indexOf("$statusTitle.Text='System reports ready'",ready)>ready);
 assert.match(menu,/\$statusTitle\.Text='Status needs review'/);
 const normal=menu.slice(menu.indexOf('$items=@('),menu.indexOf('if ($Stopped)'));
 const stopped=menu.slice(menu.indexOf('if ($Stopped)'),menu.indexOf('$primaryIndex=0'));
 const ids=v=>[...v.matchAll(/id='([^']+)'/g)].map(m=>m[1]);
 assert.deepEqual(ids(normal),['update','database-recovery','recovery','cloud-request-review','shutdown','uninstall','repair-review','repair-new','repair-test','repair-backup']);
 assert.deepEqual(ids(stopped),['backup','cancel-preparation','repair-new','cloud-request-review','repair-backup','repair-test','repair-review']);
 assert.match(menu,/\$button\.Tag=\$item\.id/);
 assert.match(menu,/\$parent\.Tag=\[string\]\$sender\.Tag;\$parent\.DialogResult=\[Windows\.Forms\.DialogResult\]::OK/);
 assert.match(menu,/\$form\.CancelButton=\$close;\$form\.ActiveControl=\$close/);
 assert.doesNotMatch(menu,/Start-Process|Remove-Item|PerformClick|Stop-Process/);
});

test('maintenance menu does not use the read-only PowerShell HOME automatic variable',()=>{
 const source=read('scripts/windows-maintenance-center.ps1');
 const menu=source.slice(source.indexOf('function Show-ArsMaintenanceMenu'),source.indexOf("$maintenanceStage='checking installation'"));
 assert.doesNotMatch(menu,/\$home\b/i);
 assert.match(menu,/\$quickActionsTab=New-Object Windows\.Forms\.TabPage/);
 assert.match(menu,/\$quickActionsTab\.Controls\.Add\(\$button\)/);
});

test('held desktop routes once to read-only results after update checks, with an explicit way back',()=>{
 const menu=read('scripts/windows-maintenance-center.ps1'),ui=read('scripts/show-windows-recovery-center.ps1');
 const start=menu.indexOf('# Take the direct read-only route');
 assert.ok(start>menu.indexOf('if ($busyStopped)'));
 const route=menu.slice(start,menu.indexOf("$maintenanceStage='opening maintenance menu'",start));
 assert.match(route,/-not \$ordinary.*-not \$mayHaveHold.*-not \$interruption/);
 assert.match(route,/-not \$RegisteredOriginalProject -and -not \$billingDetailsShown/);
 assert.match(route,/\.ars-writer-loss\.json/);
 assert.match(route,/\$billingDetailsShown=\$true[\s\S]*show-windows-recovery-center.ps1.*-FromBillingHold/);
 assert.doesNotMatch(route,/Remove-Item|Start-Process|Stop-Process|Set-Content/);
 assert.match(ui,/\$form.Tag='maintenance-menu'/);
 assert.match(ui,/\$code -ceq 'CHECKS' -and \$Data.idleExceptionReported -is \[bool\]/);
 assert.match(ui,/\$status.Text -replace '\\r\?\\n',\[Environment\]::NewLine/);
 assert.match(ui,/Support code ARS-CHECKS.*\s+\$refresh.Visible=\$false/);
 assert.match(menu,/\$data.operationalReady -is \[bool\] -and \$data.operationalReady/);
});
