# Native production-server smoke test on a disposable GitHub Windows runner only.
param([Parameter(Mandatory=$true)][string]$Project,[Parameter(Mandatory=$true)][string]$PostgresBin)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows') { throw 'Disposable Windows CI only.' }
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$root=Join-Path $env:RUNNER_TEMP ('ars-native-smoke-'+[guid]::NewGuid().ToString('N'))
$build=Join-Path $root 'app'
New-Item -ItemType Directory -Path $build -Force | Out-Null
$process=$null
$cluster=Join-Path $root 'pg'
$started=$false
function Invoke-NativeChecked([string]$program,[string[]]$arguments) {
 & $program @arguments
 if ($LASTEXITCODE -ne 0) { throw 'Native smoke command failed.' }
}
try {
 # Compare the actual locked Windows runtime against the full development
 # dependency installation. Exercise the compact tree with the real native
 # server and disposable historical business fixtures below.
 $fullFiles=@(Get-ChildItem -LiteralPath (Join-Path $Project 'node_modules') -File -Recurse -Force).Count
 foreach ($name in @('dist','package.json','package-lock.json')) {
  Copy-Item -LiteralPath (Join-Path $Project $name) -Destination (Join-Path $build $name) -Recurse
 }
 $npm=(Get-Command npm.cmd -CommandType Application | Select-Object -First 1).Source
 Push-Location -LiteralPath $build
 try {Invoke-NativeChecked $npm @('ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund')} finally {Pop-Location}
 $compactFiles=@(Get-ChildItem -LiteralPath (Join-Path $build 'node_modules') -File -Recurse -Force).Count
 if ($fullFiles -lt 1 -or $compactFiles -lt 1 -or $compactFiles -ge ($fullFiles * 0.75)) {throw 'Compact Windows runtime did not materially reduce dependency files.'}
 foreach ($name in @('lucide-react','recharts','motion','vite','react-dom')) {
  if (Test-Path -LiteralPath (Join-Path $build ('node_modules/'+$name))) {throw 'Unused frontend dependency retained in compact production tree.'}
 }
 Write-Host "Compact Windows runtime: $fullFiles -> $compactFiles dependency files."
 $fingerprint=(Get-ArsPreparedFingerprint $build).digest
 # Separate native PostgreSQL cluster; never reuse the existing CI database.
 if (Get-NetTCPConnection -LocalPort 55433 -State Listen -ErrorAction SilentlyContinue) { throw 'Disposable PostgreSQL port occupied.' }
 if (Get-NetTCPConnection -LocalPort 30123 -State Listen -ErrorAction SilentlyContinue) { throw 'Disposable application port occupied.' }
 Invoke-NativeChecked (Join-Path $PostgresBin 'initdb.exe') @('-D',$cluster,'-U','restore_admin','-A','trust','-E','UTF8','--locale=C')
 Invoke-NativeChecked (Join-Path $PostgresBin 'pg_ctl.exe') @('-D',$cluster,'-l',(Join-Path $root 'pg.log'),'-o','-h 127.0.0.1 -p 55433','-w','start')
 $started=$true
 Invoke-NativeChecked (Join-Path $PostgresBin 'createdb.exe') @('-h','127.0.0.1','-p','55433','-U','restore_admin','ars_native_ci')
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$node
 $info.WorkingDirectory=$build
 $info.Arguments='dist/server.cjs'
 $info.UseShellExecute=$false
 $info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true
 $info.RedirectStandardError=$true
 $info.EnvironmentVariables.Clear()
 foreach ($key in @('SystemRoot','WINDIR','SystemDrive')) {
  $value=[Environment]::GetEnvironmentVariable($key)
  if ($value) { $info.EnvironmentVariables[$key]=$value }
 }
 $info.EnvironmentVariables['PATH']=Join-Path $env:SystemRoot 'System32'
 foreach ($key in @('TEMP','TMP','USERPROFILE','HOME')) { $info.EnvironmentVariables[$key]=$root }
 # A private maintenance location is required by the ordinary startup guard.
 $privateLocal=Join-Path $root 'local-app-data'
 New-Item -ItemType Directory -Path $privateLocal -ErrorAction Stop | Out-Null
 $info.EnvironmentVariables['LOCALAPPDATA']=$privateLocal
 $info.EnvironmentVariables['APPDATA']=$privateLocal
 $info.EnvironmentVariables['NODE_ENV']='production'
 $info.EnvironmentVariables['DATABASE_URL']='postgresql://restore_admin@127.0.0.1:55433/ars_native_ci'
 $info.EnvironmentVariables['PORT']='30123'
 $info.EnvironmentVariables['ARS_LISTEN_HOST']='127.0.0.1'
 $info.EnvironmentVariables['JWT_SECRET']=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
 $release=(Get-Content -LiteralPath (Join-Path $build 'package.json') -Raw | ConvertFrom-Json).version
 $verifier=Join-Path $PSScriptRoot 'verify-installed-release-readiness.mjs'
 function Start-NativeApplication([string]$Port='30123') {
  $child=[Diagnostics.Process]::Start($info)
  $out=$child.StandardOutput.ReadToEndAsync()
  $err=$child.StandardError.ReadToEndAsync()
  try {
   for ($i=0;$i -lt 90;$i++) {
    if ($child.HasExited) { throw ('Native server exited: '+$err.GetAwaiter().GetResult()) }
    $ErrorActionPreference='Continue'
    $PSNativeCommandUseErrorActionPreference=$false
    & $node $verifier $release $child.Id $Port *> $null
    if ($LASTEXITCODE -eq 0 -and -not $child.HasExited) { return $child }
    Start-Sleep -Seconds 1
   }
   throw 'Native application readiness not confirmed.'
  } catch {
   if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
   $child.Dispose()
   throw
  }
 }
 function Stop-NativeApplication($child) {
  if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
  $child.Dispose()
 }
 $process=Start-NativeApplication
 $page=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:30123/' -TimeoutSec 10
 if ($page.StatusCode -ne 200 -or $page.Content -notmatch '<html') { throw 'Native frontend unavailable.' }
 # Populate the fresh synthetic database with historical business fixtures.
 $sqlFile=Join-Path $root 'historical.sql'
 @'
INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description)
VALUES('native-history-product','shop-main','Synthetic historical pipe','NATIVE-HISTORY-01','ARS','Hardware',50,100,8,2,'None','CI fixture');
INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance)
VALUES('native-history-customer','shop-main','Synthetic historical customer',0,0,10000,0);
'@ | Set-Content -LiteralPath $sqlFile -Encoding ASCII
 Invoke-NativeChecked (Join-Path $PostgresBin 'psql.exe') @('-X','-h','127.0.0.1','-p','55433','-U','restore_admin','-d','ars_native_ci','-v','ON_ERROR_STOP=1','-f',$sqlFile)
 Stop-NativeApplication $process
 $process=$null
 function Get-HistoricalRows([string]$database) {
  $query="SELECT row_to_json(p)::text FROM products p WHERE id='native-history-product'; SELECT row_to_json(c)::text FROM customers c WHERE id='native-history-customer';"
  $rows=@(& (Join-Path $PostgresBin 'psql.exe') -X -h 127.0.0.1 -p 55433 -U restore_admin -d $database -v ON_ERROR_STOP=1 -Atc $query)
  if ($LASTEXITCODE -ne 0 -or $rows.Count -ne 2) { throw 'Historical fixture missing.' }
  $rows -join [Environment]::NewLine
 }
 # Pause a real compiled POS during schema initialization and observe the
 # actual PostgreSQL transition gate, not a simulated readiness process.
 foreach ($name in @('windows-native-startup-gate-probe.mjs','verify-installed-release-readiness.mjs','windows-repair-build-switch.mjs','rehearse-windows-handoff-pointer.ps1','windows-atomic-switch.ps1','windows-switch-inspection.ps1')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $build $name)
 }
 $info.Arguments='windows-native-startup-gate-probe.mjs'
 $info.EnvironmentVariables['ARS_NATIVE_CI']='disposable-windows-runner'
 $info.EnvironmentVariables['GITHUB_ACTIONS']='true'
 $info.EnvironmentVariables['RUNNER_ENVIRONMENT']='github-hosted'
 $info.EnvironmentVariables['RUNNER_TEMP']=$root
 # PowerShell is launched from this isolated process; preserve only the OS
 # locations needed by native PowerShell, not the full runner environment.
 foreach ($key in @('ProgramFiles','ProgramFiles(x86)','ProgramData','CommonProgramFiles','CommonProgramFiles(x86)','ComSpec','PATHEXT','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS')) {
  $value=[Environment]::GetEnvironmentVariable($key)
  if ($value) {$info.EnvironmentVariables[$key]=$value}
 }
 $info.EnvironmentVariables['PSModulePath']=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\Modules'
 $historicalBeforeUpdate=Get-HistoricalRows 'ars_native_ci'
 $gateProbe=[Diagnostics.Process]::Start($info)
 try {
  $gateOut=$gateProbe.StandardOutput.ReadToEndAsync()
  $gateErr=$gateProbe.StandardError.ReadToEndAsync()
  if (-not $gateProbe.WaitForExit(600000)) { $gateProbe.Kill();$gateProbe.WaitForExit();throw 'Native startup gate test timed out.' }
  Write-Host $gateOut.GetAwaiter().GetResult()
  if ($gateProbe.ExitCode -ne 0) {throw ('Native startup gate test failed: '+$gateErr.GetAwaiter().GetResult())}
 } finally {
  $gateProbe.Dispose()
  $info.Arguments='dist/server.cjs'
  foreach ($key in @('ARS_NATIVE_CI','GITHUB_ACTIONS','RUNNER_ENVIRONMENT','RUNNER_TEMP')) {$info.EnvironmentVariables.Remove($key)}
 }
 $historical=Get-HistoricalRows 'ars_native_ci'
 if ($historical -cne $historicalBeforeUpdate) {throw 'Historical business rows changed during protected startup or rollback.'}
 $archive=Join-Path $root 'native-history.dump'
 Invoke-NativeChecked (Join-Path $PostgresBin 'pg_dump.exe') @('-h','127.0.0.1','-p','55433','-U','restore_admin','-d','ars_native_ci','-Fc','-f',$archive)
 $archiveHash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
 Invoke-NativeChecked (Join-Path $PostgresBin 'createdb.exe') @('-h','127.0.0.1','-p','55433','-U','restore_admin','ars_native_restored_ci')
 Invoke-NativeChecked (Join-Path $PostgresBin 'pg_restore.exe') @('-h','127.0.0.1','-p','55433','-U','restore_admin','-d','ars_native_restored_ci','--single-transaction','--exit-on-error','--no-owner','--no-acl',$archive)
 if ((Get-HistoricalRows 'ars_native_restored_ci') -cne $historical) { throw 'Restored historical rows differ.' }
 $info.EnvironmentVariables['DATABASE_URL']='postgresql://restore_admin@127.0.0.1:55433/ars_native_restored_ci'
 $process=Start-NativeApplication
 if ((Get-HistoricalRows 'ars_native_restored_ci') -cne $historical -or (Get-HistoricalRows 'ars_native_ci') -cne $historical -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -cne $archiveHash) { throw 'Historical fixture or archive changed during restored startup.' }
 Write-Host 'Native Windows restored database startup and historical preservation passed.'
 # Seed a synthetic administrator exclusively in the restored database.
 # Authentication loads users at application startup; stop before inserting the fixture.
 Stop-NativeApplication $process
 $process=$null
 $testEmail='native-'+[guid]::NewGuid().ToString('N')+'@example.invalid'
 $testId='native-'+[guid]::NewGuid().ToString('N')
 $testPassword=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
 Push-Location -LiteralPath $build
 try {
  $hash=@(& $node -e "console.log(require('bcryptjs').hashSync(process.argv[1],10))" $testPassword)
  if ($LASTEXITCODE -ne 0 -or $hash.Count -ne 1 -or $hash[0] -cnotmatch '^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$') { throw 'Synthetic password hash failed.' }
 } finally { Pop-Location }
 $sql="INSERT INTO users(id,email,name,role,password_hash) VALUES ('$testId','$testEmail','Native CI Administrator','Super Admin','"+$hash[0]+"');"
 Invoke-NativeChecked (Join-Path $PostgresBin 'psql.exe') @('-X','-h','127.0.0.1','-p','55433','-U','restore_admin','-d','ars_native_restored_ci','-v','ON_ERROR_STOP=1','-c',$sql)
 # Reload the persisted synthetic user through ordinary production startup.
 $process=Start-NativeApplication
 # Run the trusted CI-only probe using the same clean environment and native runtime.
 $probe=Join-Path $build 'native-restored-probe.mjs'
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'windows-native-restored-probe.mjs') -Destination $probe
 $info.Arguments='native-restored-probe.mjs'
 $info.EnvironmentVariables['ARS_NATIVE_CI']='disposable-windows-runner'
 $info.EnvironmentVariables['ARS_TEST_EMAIL']=$testEmail
 $info.EnvironmentVariables['ARS_TEST_PASSWORD']=$testPassword
 $client=[Diagnostics.Process]::Start($info)
 try {
  $clientOut=$client.StandardOutput.ReadToEndAsync()
  $clientErr=$client.StandardError.ReadToEndAsync()
  if (-not $client.WaitForExit(180000)) { $client.Kill(); $client.WaitForExit(); throw 'Native transaction probe timed out.' }
  if ($client.ExitCode -ne 0) { throw ('Native transaction probe failed: '+$clientErr.GetAwaiter().GetResult()) }
  Write-Host $clientOut.GetAwaiter().GetResult()
 } finally { $client.Dispose() }
 if ((Get-HistoricalRows 'ars_native_restored_ci') -cne $historical -or (Get-HistoricalRows 'ars_native_ci') -cne $historical -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -cne $archiveHash) { throw 'Historical fixture or archive changed during transaction probe.' }

 # Only the synthetic runner database is inspected. No shop backup is used.
 Invoke-NativeChecked (Join-Path $PostgresBin 'psql.exe') @('-X','-h','127.0.0.1','-p','55433','-U','restore_admin','-d','ars_native_restored_ci','-v','ON_ERROR_STOP=1','-c','SELECT count(*) FROM products; SELECT count(*) FROM customers; SELECT count(*) FROM sales_transactions;')
 if ((Get-ArsPreparedFingerprint (Join-Path $build 'dist')).digest -cne (Get-ArsPreparedFingerprint (Join-Path $Project 'dist')).digest) { throw 'Native executable changed.' }
 Write-Host "Native Windows production build startup and frontend verified; initial tree fingerprint: $fingerprint"

 # The native window's real authenticated shutdown helper must close the
 # compiled server, keep PostgreSQL running, and archive only its exact
 # instance record. Exercise a second startup on the same database.
 Stop-NativeApplication $process
 $process=$null
 if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {throw 'Disposable desktop application port occupied.'}
 $scriptsDir=Join-Path $build 'scripts'
 New-Item -ItemType Directory -Path $scriptsDir -Force | Out-Null
 $stopScript=Join-Path $scriptsDir 'stop-local.ps1'
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'stop-local.ps1') -Destination $stopScript
 $control=Join-Path $privateLocal 'RS Nextward\ARS Distributor\desktop-control'
 New-Item -ItemType Directory -Path $control -Force | Out-Null
 $recordPath=Join-Path $control 'instance.json'
 $info.Arguments='dist/server.cjs'
 $info.EnvironmentVariables['PORT']='3000'
 foreach ($key in @('ARS_NATIVE_CI','ARS_TEST_EMAIL','ARS_TEST_PASSWORD')) {$info.EnvironmentVariables.Remove($key)}
 $previousLocal=$env:LOCALAPPDATA
 try {
  $env:LOCALAPPDATA=$privateLocal
  Add-Type -Path (Join-Path $PSScriptRoot 'windows-native-desktop-shutdown.cs') -ReferencedAssemblies @('System.dll','System.Core.dll','System.Security.dll','System.Web.Extensions.dll')
  for ($round=0;$round -lt 3;$round++) {
   $pipeName='ars-pos-'+[guid]::NewGuid().ToString('N')
   $secret=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
   $info.EnvironmentVariables['ARS_DESKTOP_SHUTDOWN_PIPE']='\\.\pipe\'+$pipeName
   $info.EnvironmentVariables['ARS_DESKTOP_SHUTDOWN_SECRET']=$secret
   $process=Start-NativeApplication '3000'
   $ticks=$process.StartTime.ToUniversalTime().Ticks.ToString()
   $record=[ordered]@{schema=1;project=$build;pid=$process.Id;startedUtc=$ticks;pipe=$pipeName;protectedSecret=(ConvertFrom-SecureString (ConvertTo-SecureString $secret -AsPlainText -Force))}
   $record | ConvertTo-Json | Set-Content -LiteralPath $recordPath -Encoding UTF8
   $digest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash
   $blocked=$false
   try {& $stopScript -WindowClose -ExpectedPid $process.Id -ExpectedStartedUtc '1'} catch {
    if ($_.Exception.Message -notlike '*different session*') {throw}
    $blocked=$true
   }
   if (-not $blocked -or $process.HasExited -or (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $digest) {throw 'Mismatched desktop shutdown identity was not rejected.'}
   if ($round -eq 2) {
    $nativeBlocked=$false
    try {[ArsNativeShutdown]::Close($build,$privateLocal,$process.Id,1L)} catch {
     if ($_.Exception.Message -notlike '*different session*') {throw}
     $nativeBlocked=$true
    }
    if (-not $nativeBlocked -or $process.HasExited -or (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $digest) {throw 'Native shutdown accepted a mismatched process identity.'}
   }
   try {
    if ($round -lt 2) {& $stopScript -WindowClose -ExpectedPid $process.Id -ExpectedStartedUtc $ticks}
    else {[ArsNativeShutdown]::Close($build,$privateLocal,$process.Id,[long]$ticks)}
   } catch {
    $process.Refresh()
    if ($process.HasExited) {Write-Host "Independent native child exit code: $($process.ExitCode)"}
    else {Write-Host 'Independent native child is still running.'}
    throw
   }
   if (-not $process.WaitForExit(10000) -or $process.ExitCode -ne 0 -or (Test-Path -LiteralPath $recordPath) -or (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) {throw 'Native desktop graceful shutdown not verified.'}
   $archives=@(Get-ChildItem -LiteralPath $control -Filter 'closed-instance-*.json' -File)
   if ($archives.Count -ne ($round+1) -or -not @($archives | Where-Object {(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash -ceq $digest}).Count) {throw 'Verified desktop shutdown archive missing.'}
   if ((Get-HistoricalRows 'ars_native_restored_ci') -cne $historical) {throw 'Historical business rows changed during desktop shutdown.'}
   $process.Dispose()
   $process=$null
  }
  Write-Host 'Native authenticated desktop shutdown and reopening passed three times (including direct native pipe); PostgreSQL and historical rows retained.'
 } finally {$env:LOCALAPPDATA=$previousLocal}

 # Additional real compiled server check with an isolated, freshly created
 # database in this runner-only cluster. No installed Docker data is used.
 Invoke-NativeChecked (Join-Path $PostgresBin 'createdb.exe') @('-h','127.0.0.1','-p','55433','-U','restore_admin','hardware_pos_ars')
 Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'windows-native-desktop-restart-probe.mjs'),$build,$root)
 # Separate acceptance-only bundle; never change the release build or policy.
 Invoke-NativeChecked $node @((Join-Path $Project 'tests\windows-authorized-cold-start.acceptance.mjs'),$build,$root)
 # Exercise actual live writer replacement in a separate fixture-only bundle.
 Invoke-NativeChecked $node @((Join-Path $Project 'tests\windows-live-idle-publication.acceptance.mjs'),$build,$root)
 # Independently exercise actual pre-outage evidence and loss of both sessions.
 Invoke-NativeChecked $node @((Join-Path $Project 'tests\windows-live-idle-publication.acceptance.mjs'),$build,$root,'--full-outage-observation')
 $acceptanceFailed=$false
 try {
  Invoke-NativeChecked $node @((Join-Path $Project 'tests\windows-live-idle-publication.acceptance.mjs'),$build,$root,'--full-outage-recovery')
 } catch {Write-Warning $_.Exception.Message; $acceptanceFailed=$true}
 try {
  Invoke-NativeChecked $node @((Join-Path $Project 'tests\windows-wake-billing.acceptance.mjs'),$build,$root)
 } catch {Write-Warning $_.Exception.Message; $acceptanceFailed=$true}
 if ($acceptanceFailed) {throw 'Windows outage or checkout acceptance failed.'}

} finally {
 if ($process) {
  if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
  $process.Dispose()
 }
 if ($started) { Invoke-NativeChecked (Join-Path $PostgresBin 'pg_ctl.exe') @('-D',$cluster,'-m','fast','-w','stop') }
}
