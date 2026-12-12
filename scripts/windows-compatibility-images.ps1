# Native Windows process API: stderr is data, not a PowerShell error record.
# Quote each argument using Windows CRT rules, including embedded quotes
# and trailing backslashes. No shell or command string interpretation.
function Invoke-ArsCompatibilityNative([string]$Executable,[string[]]$Arguments) {
 $ErrorActionPreference='Stop'
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$Executable
 $quoted=@(foreach ($arg in $Arguments) {
  '"'+(($arg -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1')+'"'
 })
 $info.Arguments=$quoted -join ' '
 $info.UseShellExecute=$false
 $info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true
 $info.RedirectStandardError=$true
 $process=New-Object Diagnostics.Process
 $process.StartInfo=$info
 try {
  if (-not $process.Start()) {throw 'Compatibility native process did not start.'}
  # Drain both streams concurrently to prevent pipe deadlock.
  $stdout=$process.StandardOutput.ReadToEndAsync()
  $stderr=$process.StandardError.ReadToEndAsync()
  if (-not $process.WaitForExit(600000)) {
   try {$process.Kill()} catch {}
   throw 'Compatibility native command timed out.'
  }
  if (-not $stdout.Wait(5000) -or -not $stderr.Wait(5000)) {throw 'Compatibility native output did not close.'}
  $exitCode=$process.ExitCode
  # Never emit untrusted stderr into the native JSON protocol or disclose
  # raw command arguments. Exit status remains authoritative.
  if ($exitCode -ne 0) {
    $failure=[InvalidOperationException]::new("Compatibility native command failed (exit $exitCode).")
    $failure.Data['ArsNativeExitCode']=[int]$exitCode
    throw $failure
   }
  $reader=New-Object IO.StringReader($stdout.Result)
  try {while ($null -ne ($line=$reader.ReadLine())) {$line}}
  finally {$reader.Dispose()}
 } finally {$process.Dispose()}
}

# Build only disposable Linux dependency images from already verified
# package/lock files, before creating any installed maintenance hold.
# No live application tree, database, Docker socket, or secrets are mounted.
function Get-ArsCompatibilityImages($Previous,$Candidate,[bool]$Prepare,[string]$State) {
 $ErrorActionPreference='Stop'
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 . (Join-Path $PSScriptRoot 'windows-installed-release-review.ps1')
 foreach ($key in @('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')) {
  if ([Environment]::GetEnvironmentVariable($key,'Process')) {throw 'Custom Docker connection is unsupported.'}
 }
 $dockerExe=(Get-Command docker.exe -CommandType Application -All -ErrorAction Stop | Select-Object -First 1).Source
 function Invoke-ImageDocker([string[]]$Arguments) {
  Invoke-ArsCompatibilityNative $dockerExe $Arguments
 }
 $endpoint=@(Invoke-ImageDocker @('context','inspect','--format','{{.Endpoints.docker.Host}}'))
 if ($endpoint.Count -ne 1 -or $endpoint[0] -notin @('npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine')) {throw 'Local Docker engine required.'}
 $base=@(Invoke-ImageDocker @('image','inspect','--format','{{.Id}} {{.Os}}','node:22-bookworm-slim'))
 if ($base.Count -ne 1 -or $base[0] -cnotmatch '^(sha256:[a-f0-9]{64}) linux$') {throw 'Trusted local Linux Node 22 base image required.'}
 $baseId=$Matches[1]
 $postgres=@(Invoke-ImageDocker @('image','inspect','--format','{{.Id}} {{.Os}}','postgres:16-alpine'))
 if ($postgres.Count -ne 1 -or $postgres[0] -cnotmatch '^sha256:[a-f0-9]{64} linux$') {throw 'Local isolated PostgreSQL image required.'}
 $folder=Join-Path $State 'compatibility-images'
 $results=[ordered]@{}
 foreach ($role in @('previous','candidate')) {
  $release=if ($role -ceq 'previous') {$Previous} else {$Candidate}
  if ($release.digest -cnotmatch '^[a-f0-9]{64}$' -or $release.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact release required.'}
  $actual=Get-ArsInstalledReleaseReview $release.project $release.version $role $State
  if ($actual.digest -cne $release.digest -or $actual.serverDigest -cne $release.serverDigest -or $actual.project -ine $release.project) {throw 'Compatibility release identity changed.'}
  $package=Join-Path $release.project 'package.json'
  $lock=Join-Path $release.project 'package-lock.json'
  foreach ($p in @($package,$lock)) {Assert-ArsPlainPath $p}
  $packageHash=(Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant()
  $lockHash=(Get-FileHash -LiteralPath $lock -Algorithm SHA256).Hash.ToLowerInvariant()
  $receiptPath=Join-Path $folder ($release.digest+'.json')
  function Assert-Image($record) {
   if ($record.schema -ne 1 -or $record.kind -cne 'windows-compatibility-dependencies' -or $record.releaseDigest -cne $release.digest -or $record.packageDigest -cne $packageHash -or $record.lockDigest -cne $lockHash -or $record.baseImage -cne $baseId -or $record.image -cnotmatch '^sha256:[a-f0-9]{64}$' -or $record.activationAllowed -isnot [bool] -or $record.activationAllowed) {throw 'Retained compatibility image evidence differs.'}
   $inspected=@(Invoke-ImageDocker @('image','inspect',$record.image))
   $records=@(($inspected -join [Environment]::NewLine)|ConvertFrom-Json)
   if ($records.Count -ne 1 -or $records[0].Id -cne $record.image -or $records[0].Os -cne 'linux' -or $records[0].Config.Labels.'com.rsnextward.ars-lock-sha256' -cne $lockHash -or $records[0].Config.Labels.'com.rsnextward.ars-package-sha256' -cne $packageHash -or $records[0].Config.Labels.'com.rsnextward.ars-release-sha256' -cne $release.digest) {throw 'Dependency image identity mismatch.'}
   # Probe the image offline, without mounting any host data.
   $probe=@(Invoke-ImageDocker @('run','--rm','--pull=never','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','-w','/app','--entrypoint','node',$record.image,'-e','for(const p of ["pg","express","bcryptjs","dotenv"]){require.resolve(p)};console.log("ARS_DEPENDENCIES_READY")'))
   if ($probe.Count -ne 1 -or $probe[0] -cne 'ARS_DEPENDENCIES_READY') {throw 'Dependency image probe failed.'}
  }
  if (Test-Path -LiteralPath $receiptPath) {
   Assert-ArsPlainPath $receiptPath
   if ((Get-Item -LiteralPath $receiptPath).Length -gt 65536) {throw 'Invalid compatibility image receipt.'}
   $record=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
   Assert-Image $record
  } else {
   if (-not $Prepare) {throw 'Prepare compatibility images before update activation.'}
   [void][IO.Directory]::CreateDirectory($folder)
   Assert-ArsPlainPath $folder
   $name='ars-dependency-build-'+[guid]::NewGuid().ToString('N')
   $container=$null
   try {
    # Start from an exact local base ID. Only two authenticated package files
    # are copied in. Network is available for npm downloads, but installation
    # lifecycle scripts are disabled and no live credentials are passed.
    $ids=@(Invoke-ImageDocker @('create','--pull=never','--name',$name,'--label','com.rsnextward.ars-purpose=dependency-preparation','--network','bridge','--cap-drop','ALL','--security-opt','no-new-privileges','-w','/app','--entrypoint','sh',$baseId,'-c','npm ci --include=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force'))
    if ($ids.Count -ne 1 -or $ids[0] -cnotmatch '^[a-f0-9]{64}$') {throw 'Disposable build container identity unavailable.'}
    $container=$ids[0]
    $null=Invoke-ImageDocker @('cp',$package,($container+':/app/package.json'))
    $null=Invoke-ImageDocker @('cp',$lock,($container+':/app/package-lock.json'))
    $null=Invoke-ImageDocker @('start','-a',$container)
    $exit=@(Invoke-ImageDocker @('container','inspect','--format','{{.State.ExitCode}} {{.State.Running}}',$container))
    if ($exit.Count -ne 1 -or $exit[0] -cne '0 false') {throw 'Dependency build failed.'}
    # Validate the actual copied files before committing the container.
    $temp=Join-Path ([IO.Path]::GetTempPath()) ('ars-dependency-check-'+[guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($temp)
    try {
     $null=Invoke-ImageDocker @('cp',($container+':/app/package.json'),(Join-Path $temp 'package.json'))
     $null=Invoke-ImageDocker @('cp',($container+':/app/package-lock.json'),(Join-Path $temp 'package-lock.json'))
     if ((Get-FileHash -LiteralPath (Join-Path $temp 'package.json')).Hash -ine $packageHash -or (Get-FileHash -LiteralPath (Join-Path $temp 'package-lock.json')).Hash -ine $lockHash) {throw 'Copied dependency inputs changed.'}
    } finally {Remove-Item -LiteralPath $temp -Recurse -Force}
    $images=@(Invoke-ImageDocker @('commit','--change',('LABEL com.rsnextward.ars-lock-sha256='+$lockHash),'--change',('LABEL com.rsnextward.ars-package-sha256='+$packageHash),'--change',('LABEL com.rsnextward.ars-release-sha256='+$release.digest),$container))
    if ($images.Count -ne 1 -or $images[0] -cnotmatch '^sha256:[a-f0-9]{64}$') {throw 'Immutable dependency image unavailable.'}
    $record=[ordered]@{schema=1;kind='windows-compatibility-dependencies';releaseDigest=$release.digest;packageDigest=$packageHash;lockDigest=$lockHash;baseImage=$baseId;image=$images[0];activationAllowed=$false}
    Assert-Image $record
    $again=Get-ArsInstalledReleaseReview $release.project $release.version $role $State
    if ($again.digest -cne $release.digest -or $again.serverDigest -cne $release.serverDigest) {throw 'Release changed during dependency preparation.'}
    $bytes=[Text.Encoding]::UTF8.GetBytes(($record|ConvertTo-Json -Compress))
    $stream=[IO.File]::Open($receiptPath,[IO.FileMode]::CreateNew)
    try {$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
   } finally {
    # Only remove the exact disposable container created by this operation.
    # Never prune images, volumes, or unrelated containers.
    if ($container) {$null=Invoke-ImageDocker @('rm','-f',$container)}
   }
  }
  $results[$role]=$record.image
 }
 return $results
}
