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
 assert.ok(pilot.indexOf('Assert-ArsLocalDockerContext')<pilot.indexOf("Invoke-ArsDockerProbe 'inspect ars-windows-pilot-postgres'"));
 assert.ok(pilot.indexOf('while (-not (Test-DockerDaemon))')<pilot.indexOf("Invoke-ArsDockerProbe 'inspect ars-windows-pilot-postgres'"));
 assert.match(pilot,/Elapsed\.TotalSeconds -ge 180/);
 assert.match(pilot,/ars-windows-pilot_pilot_pgdata/);
 const auth=s.slice(s.indexOf("Publish-ArsStartupStage 'database'"),s.indexOf('} elseif ($dbUrl)'));
 assert.match(auth,/Test-PostgresAuth \$dbUrl/);
 assert.match(auth,/Elapsed\.TotalSeconds -ge 90/);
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
