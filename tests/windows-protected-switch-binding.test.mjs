import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {readProtectedSwitchBinding} from '../scripts/windows-protected-switch-binding.mjs';
const hash=raw=>createHash('sha256').update(raw).digest('hex').toUpperCase();
test('installed protected review binds every proposal record, receipt and ordinary shutdown evidence',()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ars-switch-review-')));
 try{
  const state=join(root,'state'),control=join(state,'desktop-control'),runtime=join(state,'runtime-prepared'),id='1.2.3-'+'a'.repeat(32),folder=join(state,'update-recovery',id);
  for(const p of [control,runtime,folder])mkdirSync(p,{recursive:true});
  const paths=[],write=(path,obj)=>{
   const raw=typeof obj==='string'?obj:JSON.stringify(obj);writeFileSync(path,raw);paths.push([path,raw]);return hash(raw);
  };
  const flags={activationAllowed:false,startupAllowed:false,rollbackAllowed:false};
  const hold={schema:1,project:root,pid:123,startedUtc:'12345',requestedAt:'2026-01-01T00:00:00Z',shutdownVerified:false,activationApproved:false};
  const cluster={database:'hardware_pos_ars',systemIdentifier:'7654321098765432101',databaseOid:'16384'};
  const configDigest=write(join(root,'.env.local'),'DATABASE_URL=fixture');
  const evidence={
   maintenance:write(join(control,'maintenance.json'),hold),
   shutdown:write(join(control,'maintenance-shutdown.json'),{...hold,shutdownVerified:true,completedAt:'2026-01-01T00:01:00Z'}),
   binding:write(join(control,'database-binding.json'),{schema:1,...cluster,activationAllowed:false}),
   runtimePreparation:write(join(runtime,'runtime-preparation.json'),{schema:1}),
   runtimeConfiguration:write(join(runtime,'.env.local'),'DATABASE_URL=fixture'),
   rollback:write(join(folder,'rollback-compatibility-rehearsal.json'),{schema:1,previousBuildDigest:'e'.repeat(64)})
  };
  const maintenanceDigest=evidence.maintenance+':'+evidence.shutdown,archiveSha256='B'.repeat(64),preparedDigest='c'.repeat(64);
  const receipt={schema:1,kind:'windows-protected-final-backup',...cluster,configDigest,maintenanceDigest,archive:'ars-hardware_pos_ars-fixture.dump',archiveSha256:archiveSha256.toLowerCase(),backupSetVerified:true,locksObserved:true,activationAllowed:false,continuousExclusionVerified:false};
  const receiptDigest=write(join(folder,'protected-final-backup.json'),receipt);
  evidence.recovery=write(join(folder,'recovery.json'),{schema:1,previousProject:root,version:'1.2.3',preparedDigest,maintenanceDigest,protectedReceiptSha256:receiptDigest,archive:receipt.archive,archiveSha256,...cluster,activationApproved:false});
  const proposalDigest=write(join(control,'runtime-activation-proposal.json'),{schema:1,kind:'runtime-activation-proposal',observationOnly:true,snapshot:{recoveryId:id,candidateVersion:'1.2.3',userSid:'fixture-user',evidence,runtimeActivated:false,...flags}});
  const intentDigest=write(join(control,'runtime-switch-intent.json'),{schema:1,kind:'runtime-switch-intent',switchId:'d'.repeat(32),observationOnly:true,...flags,binding:{recoveryId:id,proposalDigest,candidateDigest:preparedDigest,previousBuildDigest:'e'.repeat(64),maintenanceDigest:evidence.maintenance,userSid:'fixture-user'}});
  const check=()=>readProtectedSwitchBinding(root,state,id,intentDigest);
  assert.deepEqual(check().expected,cluster);
  assert.equal(check().receiptDigest,receiptDigest);
  assert.equal(check().candidateVersion,'1.2.3');
  assert.equal(check().candidateDigest,preparedDigest);
  assert.equal(check().previousBuildDigest,'e'.repeat(64));
  for(const [path,raw] of paths){
   writeFileSync(path,raw+' ');
   assert.throws(check,undefined,path);
   writeFileSync(path,raw);
  }
  const pending=join(control,'handoff-stage-0001.json');writeFileSync(pending,'{}');
  assert.throws(check,/Unresolved switching evidence/);
  rmSync(pending);assert.equal(check().intentDigest,intentDigest);
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('Windows protected review runs within the maintenance fence without granting live activation',()=>{
 const worker=readFileSync(new URL('../scripts/windows-protected-switch-review.mjs',import.meta.url),'utf8');
 const entry=readFileSync(new URL('../scripts/prepare-windows-switch-intent.ps1',import.meta.url),'utf8');
 const ui=readFileSync(new URL('../scripts/show-windows-activation-review.ps1',import.meta.url),'utf8');
 assert.match(worker,/withMaintenanceSession\(client,config.database,session=>withMaintenanceTableFence/);
 assert.match(worker,/await readProtectedMaintenanceClusterIdentity\(client,scope\)/);
 assert.match(worker,/maintenanceLocksObserved:true,publicTableLocksObserved:true,activationAllowed:false,startupAllowed:false,rollbackAllowed:false,continuousExclusionVerified:false/);
 assert.match(entry,/Protected review requires verification only/);
 assert.match(entry,/protectedReview=\$review/);
 assert.match(ui,/-Verify -ProtectedReview/);
 assert.match(ui,/Locks have been released; live installation remains locked/);
});

test('protected review resolves both release paths and retains non-authorizing selection evidence',()=>{
 const worker=readFileSync(new URL('../scripts/windows-protected-switch-review.mjs',import.meta.url),'utf8');
 const helper=readFileSync(new URL('../scripts/verify-windows-release-selection.ps1',import.meta.url),'utf8');
 assert.match(helper,/Assert-ArsInstalledLifecycleStopped/);
 assert.match(helper,/Assert-ArsPreparedFingerprint \$candidate/);
 assert.match(helper,/Get-ArsPreparedFingerprint \(Join-Path \$previous 'dist'\)/);
 assert.match(helper,/Distinct installed and candidate releases required/);
 assert.match(helper,/selectionVerified=\$true;activationAllowed=\$false;startupAllowed=\$false;rollbackAllowed=\$false/);
 assert.match(worker,/await verifySelection\(\)/);
 assert.match(worker,/release-selection-'\+initial.switchId/);
 assert.match(worker,/openSync\(path,'wx'/);
 assert.match(worker,/readBoundFile\(path,16384\).equals\(bytes\)/);
 assert.match(worker,/signal:scope.signal/);
});

test('installed protected coordinator prepares the native transaction only inside its recovery archive',()=>{
 const worker=readFileSync(new URL('../scripts/windows-protected-switch-review.mjs',import.meta.url),'utf8');
 const helper=readFileSync(new URL('../scripts/prepare-windows-protected-transaction.ps1',import.meta.url),'utf8');
 const atomic=readFileSync(new URL('../scripts/windows-atomic-switch.ps1',import.meta.url),'utf8');
 assert.match(worker,/prepare-windows-protected-transaction\.ps1/);
 assert.match(worker,/transaction\.phase!=='prepared'/);
 assert.match(helper,/\$target=Join-Path \$folder \('switch-transaction-'/);
 assert.match(helper,/Initialize-ArsAtomicSwitch \$target \$source \$SelectionDigest/);
 assert.match(helper,/\$head.record.sequence -ne 1/);
 assert.match(helper,/Existing transaction is incomplete or differs; retain for recovery/);
 assert.match(atomic,/function Initialize-ArsAtomicSwitch/);
 assert.match(atomic,/\[IO.FileMode\]::CreateNew/);
 assert.match(atomic,/Unresolved pending switch evidence/);
 assert.doesNotMatch(helper,/Set-ArsAtomicSwitchPointer|Start-ArsInstalledLifecycle|Remove-Item/);
});

test('installed archive review prevents cancelling interrupted switch and shows responsive protected progress',()=>{
 const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
 assert.match(read('windows-switch-inspection.ps1'),/function Get-ArsArchivedSwitchReview/);
 assert.match(read('prepare-windows-switch-intent.ps1'),/Archived switch transaction requires recovery; cancellation blocked/);
 assert.match(read('prepare-windows-switch-intent.ps1'),/Prepared recovery transaction mismatch/);
 assert.match(read('windows-maintenance-center.ps1'),/Get-ArsArchivedSwitchReview \$control \$archiveRoot/);
 assert.match(read('show-windows-activation-review.ps1'),/function Start-ProtectedReview/);
 assert.match(read('show-windows-activation-review.ps1'),/\$progress.Style='Marquee'/);
 assert.match(read('rehearse-windows-switch-journal.ps1'),/Interrupted forward pointer accepted for cancellation/);
});

test('one-click update preparation retains independent safety checks and never starts live release',()=>{
 const batch=readFileSync(new URL('../scripts/prepare-windows-update-batch.ps1',import.meta.url),'utf8');
 for(const name of ['prepare-windows-runtime-storage.ps1','windows-database-binding.ps1','rehearse-windows-update-container.ps1','plan-windows-update-switch.ps1','prepare-windows-runtime-activation.ps1','prepare-windows-switch-intent.ps1'])assert.ok(batch.includes(name),name);
 assert.match(batch,/PREPARE PROTECTED UPDATE/);
 assert.match(batch,/COPY package.json package-lock.json/);
 assert.match(batch,/-CandidateStartup -PreviousVersion/);
 assert.match(batch,/ProtectedReview=\$true/);
 assert.match(batch,/Assert-ArsInstalledLifecycleStopped/);
 assert.doesNotMatch(batch,/Start-ArsInstalledLifecycle|Set-ArsAtomicSwitchPointer|docker compose/);
});

test('verified preparation crash prefixes are resumable but never cancellable or launchable',()=>{
 const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
 const inspection=read('windows-switch-inspection.ps1');
 const atomic=read('windows-atomic-switch.ps1');
 for(const stage of ['directory-missing','empty','receipt-only','previous-pointer-only'])assert.ok(inspection.includes(stage));
 assert.match(atomic,/function Resume-ArsAtomicSwitchPreparation/);
 assert.match(read('prepare-windows-protected-transaction.ps1'),/Resume-ArsAtomicSwitchPreparation \$target \$source \$SelectionDigest/);
 assert.match(read('prepare-windows-update-batch.ps1'),/prior.canResumePreparation/);
 assert.match(read('rehearse-windows-switch-journal.ps1'),/Unexpected pending evidence accepted/);
 assert.match(read('windows-maintenance-center.ps1'),/PreferredRecoveryId \$completed\[0\]/);
 assert.match(read('show-windows-final-backup.ps1'),/Write-Output \$job.completedId/);
});
