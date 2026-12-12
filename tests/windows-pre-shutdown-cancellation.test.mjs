import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {validatePreShutdownObservation} from '../scripts/windows-pre-shutdown-cancellation.mjs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('maintenance switch is never assigned a dictionary and receipt uses separate record',()=>{
 const s=read('stop-local.ps1');
 assert.doesNotMatch(s,/\$maintenance\s*=/i);
 assert.match(s,/\$maintenanceRecord=\[ordered\]/);
 assert.match(s,/\$maintenanceRecord.shutdownVerified=\$true/);
 assert.match(s,/if \(\$Maintenance\)/);
});
test('coordinated shutdown uses authenticated toolkit and verifies exact pending release binding',()=>{
 const s=read('windows-installed-update-native.ps1'),b=read('windows-coordinator-shutdown-binding.ps1'),stop=read('stop-local.ps1'),start=read('start-local.ps1');
 assert.match(s,/Join-Path \$toolkitScripts 'stop-local.ps1'\) -DesktopLaunch -Maintenance -CoordinatorUpdateId \$request.updateId -CoordinatorPreviousProject \$binding.project/);
 assert.match(s,/Join-Path \$toolkitScripts 'start-local.ps1'\) -DesktopLaunch -CoordinatorRestartId \$receipt.id/);
 for(const fragment of ['installed-update-pending.json','orchestration.json','installed-selected-release.json','runtime-registration.json','saved.previous.digest','saved.previous.serverDigest','hold.id','Get-FileHash'])assert.ok(b.includes(fragment),fragment);
 assert.match(stop,/elseif \(\$coordinated\) \{/);
 assert.match(stop,/if \(\$DesktopLaunch -and -not \$coordinated\)/);
 assert.match(stop,/if \(\$coordinated\) \{throw\}/);
 assert.match(start,/if \(\$coordinated\) \{Publish-ArsStartupStage 'failed';throw\}/);
 assert.match(stop,/WaitForExit\(120000\)/);
 assert.match(stop,/\$process.ExitCode -ne 0/);
 assert.doesNotMatch(b,/Remove-Item|Stop-Process/);
});
function fixture(){
 const id='a'.repeat(32),project='C:\\ARS',previous={project,version:'1.0.12',digest:'b'.repeat(64)},candidate={version:'1.0.19',digest:'c'.repeat(64)};
 return {id,review:{schema:1,kind:'installed-recovery-review',state:'preparation-interrupted',phase:'empty',id,activationAllowed:false,recoveryAuthorized:false,backupReceiptMatched:false,migrationToolkitRequired:true,previousVersion:'1.0.12',candidateVersion:'1.0.19',binding:{previous,candidate}},hold:{schema:1,kind:'installed-update-pending',id,activationAllowed:false,previous:previous.digest,candidate:candidate.digest},saved:{schema:1,id,activationAllowed:false,previous,candidate},instance:{schema:1,project,pid:100,startedUtc:'123'},running:{schema:1,project,pid:100,startedUtc:'123',instanceDigest:'d'.repeat(64)},ready:{ok:true,status:'ready',database:'reachable',operationalReady:true,businessTrafficAllowed:true,buildVersion:'1.0.12',processId:100}};
}
test('only exact empty pre-shutdown state and unchanged live original are accepted',()=>{
 assert.equal(validatePreShutdownObservation(fixture()),true);
 for(const [field,key,value] of [['review','state','preparation-retry-review'],['review','phase','prepared'],['review','backupReceiptMatched',true],['hold','id','e'.repeat(32)],['running','pid',101],['running','startedUtc','456'],['ready','buildVersion','1.0.19'],['ready','operationalReady',false]]){
  const f=fixture();f[field][key]=value;assert.throws(()=>validatePreShutdownObservation(f));
 }
});
test('cancellation preserves hold and does not start or stop application or mutate database',()=>{
 const s=read('windows-pre-shutdown-cancellation.mjs'),cli=read('cancel-windows-scoped-pre-shutdown.mjs');
 assert.match(s,/rename\(holdPath,archived\)/);
 assert.match(s,/await inventory\(\)/);
 assert.doesNotMatch(s,/unlink\(|rm\(|DROP DATABASE|kill\(/);
 assert.match(cli,/authenticatedMigrationObservation/);
 assert.match(cli,/verifyDatabase:db.verifyDatabase/);
 assert.doesNotMatch(cli,/orchestrateInstalledUpdate|ensureMaintenanceShutdown|restartAndVerify/);
});

test('native coordinator flags reject incomplete or mixed modes before acquiring the launcher mutex',{skip:process.platform!=='win32'},()=>{
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 for(const [name,args,message] of [
  ['stop-local.ps1',['-DesktopLaunch','-CoordinatorUpdateId','a'.repeat(32)],'Exact coordinated maintenance shutdown required'],
  ['stop-local.ps1',['-DesktopLaunch','-Maintenance','-CoordinatorUpdateId','bad','-CoordinatorPreviousProject','C:\\fixture'],'Exact coordinated maintenance shutdown required'],
  ['start-local.ps1',['-CoordinatorRestartId','a'.repeat(32)],'Exact coordinated restart required'],
  ['start-local.ps1',['-DesktopLaunch','-CoordinatorRestartId','bad'],'Exact coordinated restart required']
 ]){
  const result=spawnSync(ps,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('../scripts/'+name,import.meta.url)),...args],{encoding:'utf8',timeout:10000,windowsHide:true});
  assert.ifError(result.error);assert.notEqual(result.status,0);assert.ok(result.stderr.includes(message));
 }
});
