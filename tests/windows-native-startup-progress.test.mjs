import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8');
test('native startup screen reports actual stage and elapsed time, not estimated completion',()=>{
 const vbs=read('Launch-Hardware-POS.vbs'),host=read('scripts/windows-desktop-host.cs'),splash=read('scripts/windows-native-startup-window.cs'),launcher=read('scripts/start-local.ps1');
 assert.match(vbs,/ARS-Distributors\.exe/);
 assert.match(vbs,/ --launch/);
 assert.match(host,/new ArsStartupWindow\(project\)/);
 assert.match(splash,/ProgressBarStyle\.Marquee/);
 assert.match(splash,/clock\.Elapsed\.TotalSeconds/);
 assert.match(splash,/stages\.TryGetValue/);
 assert.match(splash,/worker\.BeginOutputReadLine/);
 assert.match(splash,/worker\.WaitForExit\(250\)/);
 assert.doesNotMatch(splash,/\.Kill\(|File\.Delete/);
 for(const stage of ['installation','docker','database','verify','recovery','server','window','failed']){
  assert.ok(launcher.includes("Publish-ArsStartupStage '"+stage+"'"),stage);
  assert.ok(splash.includes('{"'+stage+'",'),stage);
 }
});
test('pilot startup waits for local engine, authenticates the existing database, and retains independent binding verification',()=>{
 const s=read('scripts/start-local.ps1');
 const pilot=s.slice(s.indexOf("Publish-ArsStartupStage 'docker'"),s.indexOf('$jwtLine'));
 const inspect=s.slice(s.indexOf('function Get-ArsPilotContainer'),s.indexOf('function Start-DockerDesktopIfAvailable'));
 assert.ok(inspect.indexOf('Assert-ArsLocalDockerContext')<inspect.indexOf("Invoke-ArsDockerProbe 'inspect ars-windows-pilot-postgres'"));
 assert.ok(pilot.indexOf('while (-not (Test-DockerDaemon))')<pilot.indexOf('$db=Get-ArsPilotContainer'));
 assert.match(pilot,/Elapsed\.TotalSeconds -ge 180/);
 assert.match(pilot,/\$inventoryDeadline.Elapsed\.TotalSeconds -ge 120/);
 const context=pilot.indexOf('while (-not (Assert-ArsLocalDockerContext -AllowUnavailable))');
 assert.ok(context>=0&&context<pilot.indexOf('if (-not (Test-DockerDaemon))'));
 for(const step of ['context','engine','inventory'])assert.ok(pilot.includes('Update-ArsStartupWait $'+step+'Deadline $'+step+'Progress'));
 assert.match(s,/\$Progress\.resumes -lt 3/);
 assert.match(inspect,/ars-windows-pilot_pilot_pgdata/);
 assert.match(inspect,/\$candidate\.Id -cne \$ExpectedId/);
 const auth=s.slice(s.indexOf("Publish-ArsStartupStage 'database'"),s.indexOf('} elseif ($dbUrl)'));
 assert.match(auth,/Test-PostgresAuth \$dbUrl/);
 assert.match(auth,/Elapsed\.TotalSeconds -ge 180/);
 assert.match(auth,/Update-ArsStartupWait \$databaseDeadline \$databaseProgress/);
 assert.match(auth,/\$beforeResume -ne \$databaseProgress\.resumes\) \{\$nextContainerCheck=0;\$verifiedRunning=\$false;\$firstContainerObservation=\$false\}/);
 assert.doesNotMatch(auth,/Test-NetConnection\s+-/);
 assert.match(s,/connectionTimeoutMillis: 2000, query_timeout: 2000/);
 assert.match(s,/windows-database-binding\.ps1/);
 const binding=s.indexOf("windows-database-binding.ps1");
 const launch=s.indexOf("Start-Process -FilePath $arsNode -ArgumentList 'dist/server.cjs'");
 assert.ok(binding>=0 && launch>binding,'independent binding verification must precede server startup');
 assert.match(s,/if \(\$DesktopLaunch\) \{\$arsNode=Resolve-ArsPlainNodeExecutable\}/);
 assert.doesNotMatch(s,/Start-Process -FilePath \(Get-Command node\)/);
 assert.match(s,/Complete-ArsVerifiedDesktopRestart/);
 assert.match(s,/if \(\$readinessExit -ne 2\)/);
 assert.match(s,/Existing POS identity changed or is not verified/);
});

test('resume recovery repeatedly inspects only the pinned database container and confirms it before authentication succeeds',()=>{
 const s=read('scripts/start-local.ps1');
 const a=s.slice(s.indexOf("Publish-ArsStartupStage 'database'"),s.indexOf('} elseif ($dbUrl)'));
 const i=s.slice(s.indexOf('function Get-ArsPilotContainer'),s.indexOf('function Start-DockerDesktopIfAvailable'));
 assert.match(i,/\$candidate\.Id -cne \$ExpectedId/);
 assert.match(i,/\$candidate\.Config\.Labels/);
 assert.match(i,/\$candidate\.Mounts/);
 assert.match(i,/\$candidate\.HostConfig\.PortBindings/);
 assert.match(a,/Get-ArsPilotContainer \$pilotContainerId/);
 assert.match(a,/\$current\.State\.Restarting/);
 assert.match(a,/\$current\.State\.Paused/);
 assert.ok(a.indexOf('$current=Get-ArsPilotContainer')<a.indexOf('$null=Try-StartDockerCompose'));
 assert.ok(a.indexOf('Test-PostgresAuth $dbUrl')<a.indexOf('$confirmed=Get-ArsPilotContainer'));
 assert.ok(a.indexOf('$confirmed=Get-ArsPilotContainer')<a.indexOf('$dbReady=$true'));
 assert.doesNotMatch(a,/docker compose up|docker rm|docker restart|docker volume/);
});

test('temporary Docker context inspection failure may retry but an invalid or remote context is rejected',()=>{
 const s=read('scripts/start-local.ps1');
 const context=s.slice(s.indexOf('function Assert-ArsLocalDockerContext'),s.indexOf('function Get-ArsPilotContainer'));
 assert.match(context,/\$env:DOCKER_HOST -or \$env:DOCKER_CONTEXT/);
 assert.match(context,/if \(-not \$context.success\) \{\s*if \(\$AllowUnavailable\) \{return \$false\}/);
 assert.match(context,/Invalid local Docker context/);
 assert.match(context,/requires a local Windows Docker endpoint/);
 assert.match(s,/if \(-not \(Assert-ArsLocalDockerContext -AllowUnavailable\)\) \{return \$null\}/);
});
