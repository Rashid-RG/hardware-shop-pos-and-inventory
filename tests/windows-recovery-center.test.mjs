import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../scripts/show-windows-recovery-center.ps1',import.meta.url),'utf8');
test('offline recovery center uses verified binding and read-only diagnostics',()=>{
 assert.match(source,/windows-database-binding\.ps1/);
 assert.match(source,/bindingMatched -ne \$true/);
 assert.match(source,/writer-loss-offline-diagnostics\.mjs/);
 assert.match(source,/startupAllowed -ne \$false/);
 assert.doesNotMatch(source,/-Register|Remove-Item|Start-Process|runIncidentRestore|docker compose up/);
});

test('Windows recovery center recognizes installed pilot binding and registered runtime without authorizing startup',()=>{
 assert.ok(source.includes("$saved.database -cnotin @('hardware_pos','hardware_pos_ars') -or $saved.port -ne 5433"));
 assert.match(source,/Get-ArsWindowsBackupRuntimeRoot \$project/);
 const resolver=readFileSync(new URL('../scripts/windows-runtime-paths.ps1',import.meta.url),'utf8');
 assert.match(resolver,/Get-ArsRegisteredPermanentRuntime \$record\.project \$state/);
 assert.match(resolver,/installed-selected-release\.json/);
 assert.match(resolver,/installed-operational-release\.json/);
 assert.match(resolver,/Backup release selection differs/);
 assert.match(source,/finally \{\[Environment\]::SetEnvironmentVariable\('ARS_RUNTIME_ROOT',\$previousRuntime,'Process'\)\}/);
});

test('graphical backup test selects a managed archive and never authorizes live restore',()=>{
 assert.match(source,/Windows.Forms.OpenFileDialog/);
 assert.match(source,/TEST ISOLATED BACKUP/);
 assert.match(source,/writer-loss-backup-test\.mjs/);
 assert.match(source,/result\.recoveryAllowed -ne \$false/);
});

test('Windows recovery has a single diagnostics handler and a guarded review preparation action',()=>{
 assert.equal((source.match(/\$refresh\.Add_Click\(/g)||[]).length,1);
 assert.equal((source.match(/\$form\.ShowDialog\(/g)||[]).length,1);
 assert.match(source,/noDatabaseActivityObserved -ne \$true/);
 assert.match(source,/writer-loss-prepare-review\.mjs/);
 assert.match(source,/PREPARE INCIDENT REVIEW/);
});

test('graphical verification retains review evidence without enabling startup',()=>{
 assert.match(source,/Verify review and backup/);
 assert.match(source,/writer-loss-review-workflow\.mjs/);
 assert.match(source,/VERIFY INCIDENT REVIEW/);
 assert.match(source,/result\.state -cne 'review-evidence-ready'/);
});

test('Windows administrator review masks passwords and sends credentials through stdin',()=>{
 assert.match(source,/UseSystemPasswordChar=\$true/);
 assert.match(source,/\$payload \| & \$node \$entry/);
 assert.match(source,/VERIFY ADMIN REVIEW/);
 assert.match(source,/protected-review-observed/);
});

test('graphical final backup does not grant recovery',()=>{
 assert.match(source,/Create verified backup/);
 assert.match(source,/writer-loss-final-backup\.mjs/);
 assert.match(source,/CREATE VERIFIED INCIDENT BACKUP/);
});

test('Windows explains interrupted initialization separately without offering replay',()=>{
 const start=source.indexOf("} elseif ($closure.state -ceq 'cold-start-initialization-interrupted')");
 const end=source.indexOf("} elseif ($closure.state -in @('restart-pending-review'",start);
 assert.ok(start>=0&&end>start);
 const block=source.slice(start,end);
 assert.match(block,/Recorded initialization checkpoints/);
 assert.match(block,/last unrecorded operation may have committed/);
 assert.match(block,/Support reference/);
 assert.match(block,/cold-start-not-attempted/);
 assert.match(block,/cold-start-invalid/);
 assert.doesNotMatch(block,/Start-Process|Remove-Item|COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT|CLOSE VERIFIED WRITER INCIDENT|CLOSE SIGNED SUPPORT INCIDENT/);
 assert.match(block,/COMPARE INTERRUPTED INITIALIZATION/);
 assert.match(block,/automaticReplayAllowed -ne \$false/);
 assert.match(block,/schemaAndSequencesVerified -ne \$false/);
});

test('recovery center retains one complete support reference predicate and a single dialog',()=>{
 assert.equal((source.match(/\$closure\.incidentDigest -cmatch '\^\[a-f0-9\]\{64\}\$'/g)||[]).length,1);
 assert.equal((source.match(/\$form\.ShowDialog\(/g)||[]).length,1);
});

test('graphical interrupted review import retains evidence without starting the POS',()=>{
 const block=source.slice(source.indexOf('$continuationImport.Add_Click({'),source.indexOf('$refresh.Add_Click({'));
 assert.match(block,/VERIFY INTERRUPTED CONTINUATION REVIEW/);
 assert.match(block,/receiptRetained -ne \$true/);
 assert.match(block,/automaticReplayAllowed -ne \$false/);
 assert.match(block,/cold-start-initialization-interrupted/);
 assert.doesNotMatch(block,/Start-Process|Remove-Item|COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT|CLOSE SIGNED SUPPORT INCIDENT/);
});

test('final graphical operational handoff requires explicit consent and verified receipt',()=>{
 const b=source.slice(source.indexOf("} elseif ($closure.state -ceq 'interrupted-readiness-observation-required')"),source.indexOf("} elseif ($closure.state -ceq 'interrupted-readiness-attempt-incomplete')"));
 assert.match(b,/\$closure.operationalReleaseAvailable -eq \$true/);
 assert.match(b,/EXPORT OPERATIONAL RELEASE REQUEST/);
 assert.match(b,/Windows.Forms.SaveFileDialog/);
 assert.match(b,/Windows.Forms.OpenFileDialog/);
 assert.match(b,/Activate verified POS/);
 assert.match(b,/ACTIVATE VERIFIED OPERATIONAL RECOVERY/);
 assert.match(b,/\$activated.businessTrafficAllowed -ne \$true/);
 assert.match(b,/\$activated.operationalReady -ne \$true/);
 assert.match(b,/\$activated.schemaReplayAllowed -ne \$false/);
 assert.match(b,/\$activated.liveRestorePerformed -ne \$false/);
 assert.doesNotMatch(b,/Start-Process|Remove-Item|Stop-Process/);
});

test('incident review uses one scrollable form with all five actual findings and no sequential prompts',()=>{
 const dialog=source.slice(source.indexOf('function Read-ArsIncidentReviewNotes'),source.indexOf('$review=New-Object Windows.Forms.Button'));
 const action=source.slice(source.indexOf('$review.Add_Click({'),source.indexOf('$verifyReview=New-Object Windows.Forms.Button'));
 assert.ok(dialog.length>0&&action.length>0);
 for(const key of ['previousSession','invoices','payments','inventory','accounting'])assert.ok(dialog.includes(key+'='),key);
 assert.match(dialog,/Enable-ArsMaintenanceViewport \$dialog/);
 assert.equal((dialog.match(/\$dialog\.ShowDialog\(\$Owner\)/g)||[]).length,1);
 assert.match(dialog,/\$input\.MaxLength=2000/);
 assert.match(dialog,/IsNullOrWhiteSpace\(\$value\)/);
 assert.match(dialog,/\$notes\[\$key\]=\$value/);
 assert.match(dialog,/DialogResult\]::Cancel/);
 assert.doesNotMatch(dialog,/InputBox|writer-loss-prepare-review\.mjs|WriteAll|Remove-Item/);
 assert.doesNotMatch(action,/InputBox/);
 assert.ok(action.indexOf('if ($null -eq $notes) {return}')<action.indexOf('Retain these actual review findings?'));
 assert.match(action,/noDatabaseActivityObserved -ne \$true/);
 assert.match(action,/PREPARE INCIDENT REVIEW/);
 assert.match(action,/result\.startupAllowed -ne \$false/);
 assert.match(action,/result\.recoveryAllowed -ne \$false/);
});

test('incident stop verifies selected updates against original storage before contacting the process',()=>{
 const stop=readFileSync(new URL('../scripts/stop-local.ps1',import.meta.url),'utf8');
 const review=stop.slice(stop.indexOf('if ($IncidentReview) {'),stop.indexOf('$secure=ConvertTo-SecureString'));
 for(const check of ['Get-ArsRegisteredPermanentRuntime $registered.project $state','$root=$chosen.project','$runtime=Get-ArsWindowsBackupRuntimeRoot $root','$runtime -ine $permanent','$record.project -ine $root','$incident.pid -ne $process.Id','Incident release changed during review.'])
  assert.ok(review.includes(check),check);
 assert.ok(review.indexOf('$root=$chosen.project')<review.indexOf('$record.project -ine $root'));
 assert.doesNotMatch(review,/\$root=\$record\.project|Remove-Item|Stop-Process/);
});

test('cashier check exits before interactive tools, with one guided step and optional toolbox',()=>{
 const start=source.indexOf('if ($cashierMode) {');
 const branch=source.slice(start,source.indexOf("if ($closure.state -ceq 'idle-publication-unsettled')",start));
 assert.match(branch,/writer-loss-offline-diagnostics\.mjs/);
 assert.match(branch,/Get-ArsCashierSummary \$data\s+return/);
 assert.doesNotMatch(branch,/MessageBox|ShowDialog|PerformClick|\.Add_Click|Read-ArsIncidentReviewNotes/);
 assert.match(source,/\$button.Visible=\$advancedRecovery.Checked -and \$allTools.Checked/);
 assert.match(source,/if \(\$advancedRecovery.Checked -and \$script:recommendedRecoveryAction/);
 assert.match(source,/if \(-not \$advancedRecovery.Checked\) \{\$refresh.PerformClick\(\)\}/);
 assert.match(source,/\$picker.FileName=\$script:verifiedReviewArchive/);
});

import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectReviewEntry} from '../scripts/writer-loss-inspection.mjs';

test('existing or interrupted review never asks for duplicate findings',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-form-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const a={state:'reconciliation-required',incidentDigest:'a'.repeat(64)};
 const b={...a,incidentDigest:'b'.repeat(64)};
 assert.equal(await inspectReviewEntry(root,{}),'unknown');
 assert.equal(await inspectReviewEntry(root,a),'new');
 await mkdir(join(root,'writer-loss-evidence',a.incidentDigest),{recursive:true});
 assert.equal(await inspectReviewEntry(root,a),'retained');
 assert.equal(await inspectReviewEntry(root,b),'new');
 await writeFile(join(root,'.ars-writer-loss-review.json'),'incomplete');
 assert.equal(await inspectReviewEntry(root,b),'retained');
});

test('review entry check precedes the file picker and fresh backup rechecks diagnostics',()=>{
 const action=source.slice(source.indexOf('$review.Add_Click({'),source.indexOf('$verifyReview=New-Object'));
 assert.match(action,/Get-ArsReviewGuidance \$diagnostic[\s\S]*?if \(\$guidance\)[\s\S]*?return[\s\S]*?Windows.Forms.OpenFileDialog/);
 assert.match(action,/Test-ArsReviewSuggestion \$diagnostic/);
 const backup=source.slice(source.indexOf('$freshBackup.Add_Click({'),source.indexOf('$continuationImport=New-Object'));
 assert.match(backup,/fresh-incident-backup-verified[\s\S]*writer-loss-offline-diagnostics[\s\S]*Get-ArsReviewGuidance \$data[\s\S]*Test-ArsReviewSuggestion \$data[\s\S]*if \(-not \$guidance\)[\s\S]*Set-ArsRecoveryRecommendation 'review'/);
 assert.doesNotMatch(backup,/PerformClick|Read-ArsIncidentReviewNotes|PREPARE INCIDENT REVIEW/);
});

import {inspectWriterLoss,observedHeartbeatTimeout} from '../scripts/writer-loss-inspection.mjs';
test('only one matching managed incident may explain a wake-time timeout, never authorize billing',async t=>{
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-incident-')));
 t.after(()=>rm(state,{recursive:true,force:true}));
 const root=join(state,'runtime'),control=join(state,'desktop-control');
 await mkdir(root);await mkdir(control);
 const marker=join(root,'.ars-writer-loss.json');
 await writeFile(marker,JSON.stringify({schema:1,reason:'writer-lease-lost',reconciliationRequired:true,pid:123,recordedAt:'2026-12-22T06:20:19.573Z'}));
 const incident=await inspectWriterLoss(root);
 const check=()=>observedHeartbeatTimeout(root,incident,state);
 const save=(letter,patch={})=>writeFile(join(control,'session-diagnostic-'+letter.repeat(32)+'-writer-cause.json'),
  JSON.stringify({schema:1,kind:'windows-writer-failure-diagnostic',pid:123,pipe:'ars-pos-'+letter.repeat(32),
   recordedAt:'2026-12-22T06:20:19.586Z',checkpointDigest:'f'.repeat(64),startupAllowed:false,
   recoveryAllowed:false,startupGateHeld:false,origin:'heartbeat',classification:'query-read-timeout',...patch}));
 assert.equal(await check(),false);
 for(const patch of [{pid:124},{origin:'commit'},{startupGateHeld:true},{classification:'session-ended'},
    {recoveryAllowed:true},{pipe:'invalid'},{recordedAt:'2026-12-22T10:20:19Z'}]){
  await save('a',patch);assert.equal(await check(),false);
 }
 await save('a');assert.equal(await check(),true);
 assert.equal(await observedHeartbeatTimeout(root,incident,join(state,'other')),false);
 assert.deepEqual(await inspectWriterLoss(root),incident);
 assert.equal(incident.startupAllowed,false);assert.equal(incident.recoveryAllowed,false);
 await save('b');assert.equal(await check(),false);
});

test('unresolved first review goes to support before suggesting a backup or questionnaire',()=>{
 const guided=source.slice(source.indexOf("elseif ($data.checks.evidenceIntegrityMatched -ne $true) {",source.indexOf("$refresh.Add_Click({")),source.indexOf("$diagnosticStage='approval-preflight'"));
 assert.match(guided,/Get-ArsSupportSummary \$data[\s\S]*if \(\$guidance\)[\s\S]*elseif \(\$support\)[\s\S]*Set-ArsSupportSummary \$support[\s\S]*elseif \(Test-ArsReviewSuggestion[\s\S]*'freshBackup'/);
 const fresh=source.slice(source.indexOf('$freshBackup.Add_Click({'),source.indexOf('$continuationImport=New-Object'));
 assert.match(fresh,/Test-ArsReviewSuggestion \$data[\s\S]*Get-ArsSupportSummary \$data[\s\S]*\$guidance=\$support[\s\S]*if \(-not \$guidance\)[\s\S]*Set-ArsRecoveryRecommendation 'review'/);
});

import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {inspectHeartbeatTimeout} from '../scripts/writer-loss-inspection.mjs';

test('managed heartbeat diagnostic preserves adjacent idle evidence without granting restart',async t=>{
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-idle-hint-')));
 t.after(()=>rm(state,{recursive:true,force:true}));
 const runtime=join(state,'runtime'),control=join(state,'desktop-control');
 await mkdir(runtime);await mkdir(control);
 const hash=b=>createHash('sha256').update(b).digest('hex');
 const id='c'.repeat(32),pipe='ars-pos-'+id,pid=123;
 const marker=join(runtime,'.ars-writer-loss.json');
 await writeFile(marker,JSON.stringify({schema:1,pid,recordedAt:new Date().toISOString(),reason:'writer-lease-lost',reconciliationRequired:true}));
 const incident=await inspectWriterLoss(runtime);
 const busy={schema:1,kind:'windows-desktop-session-checkpoint',pid,pipe,sequence:3,phase:'busy',activationAllowed:false};
 const encoded=r=>JSON.stringify(r)+'\n';
 const checkpoint=join(control,'session-checkpoint-'+id+'.json');
 await writeFile(checkpoint,encoded(busy));
 const prior={activity:'idle-observed',sequence:2,checkpointDigest:hash(encoded({...busy,sequence:2,phase:'idle'}))};
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const code=server.slice(server.indexOf('const retainManagedWriterFailure='),server.indexOf('const flagWriterLeaseLoss ='));
 const record=runInNewContext(stripTypeScriptTypes(code)+'\nretainManagedWriterFailure',{
  fs,path,Buffer,createHash,process:{pid,platform:'win32',env:{ARS_DESKTOP_SHUTDOWN_PIPE:pipe}},
  managedDesktopCheckpoint:true,desktopCheckpoint:{},startupGateHeld:false,
  stageScope:{getStore:()=>undefined},backgroundMutationActive:false,manualBackupRunning:false,pendingMutationRequests:0,writerHeartbeatRetrying:false,
  installedStartupLocations:()=>({runtime,control}),checkpointName:()=>path.basename(checkpoint),
  readDesktopEvidence:file=>{const raw=readFileSync(file);return {raw,digest:hash(raw)};},
  parseDesktopEvidence:e=>JSON.parse(e.raw.toString()),classifyWriterFailure:()=>'query-read-timeout'
 });
 const diagnostic=join(control,'session-diagnostic-'+id+'-writer-cause.json');
 const check=()=>inspectHeartbeatTimeout(runtime,incident,state);
 const timeout={heartbeatTimeoutObserved:true};
 for(const input of [undefined,{activity:'unsettled-or-unknown'},{...prior,sequence:4},{...prior,checkpointDigest:'e'.repeat(64)}]){
  record(Error('private-fixture'),'heartbeat',input);
  assert.deepEqual(await check(),timeout);
  await rm(diagnostic);
 }
 record(Error('private-fixture'),'heartbeat',prior);
 assert.deepEqual(await check(),{...timeout,idleBeforeTimeoutObserved:true});
 const saved=readFileSync(diagnostic,'utf8');
 assert.doesNotMatch(saved,/private-fixture|checkpointSnapshot/);
 const intent=join(control,'commit-intent-pending.json');
 await writeFile(intent,'pending');
 assert.deepEqual(await check(),timeout);
 await rm(intent);
 for(const patch of [{sequence:9},{idleDigest:'f'.repeat(64)},{incidentDigest:'f'.repeat(64)}]){
  const r=JSON.parse(saved);
  Object.assign(r.beforeLoss,patch);
  await writeFile(diagnostic,encoded(r));
  assert.deepEqual(await check(),timeout);
 }
 await writeFile(diagnostic,saved);
 await writeFile(checkpoint,encoded({...busy,sequence:4}));
 assert.deepEqual(await check(),timeout);
 assert.deepEqual(await inspectWriterLoss(runtime),incident);
 assert.deepEqual(fs.readdirSync(runtime),['.ars-writer-loss.json']);
});

test('cashier check selects one next action and never copies automatically',()=>{
 const handler=source.slice(source.indexOf('$refresh.Add_Click({'),source.indexOf('$form.Add_Shown({'));
 assert.match(handler,/\$checkInApp=\$false[\s\S]*?\$checkInApp=Test-ArsCheckInApp \$data/);
 const choice=handler.slice(handler.indexOf('if ($checkInApp)'));
 const [status,review]=choice.split('} else {');
 assert.match(status,/Set-ArsSupportSummary\s+\$sub.Text=/);
 assert.match(status,/\$form.ActiveControl=\$close/);
 assert.match(review,/Get-ArsCashierHandoff[\s\S]*?\$form.ActiveControl=\$copySummary/);
 assert.doesNotMatch(handler,/Clipboard/);
 const copy=source.slice(source.indexOf('$copySummary.Add_Click'),source.indexOf('function Get-ArsRetainedStep'));
 assert.match(copy,/Clipboard\]::SetText\(\$script:supportSummary\)/);
 assert.match(copy,/Read the support code/);
 assert.doesNotMatch(copy,/ShowDialog|PerformClick|Start-Process|Invoke-WebRequest/);
});
