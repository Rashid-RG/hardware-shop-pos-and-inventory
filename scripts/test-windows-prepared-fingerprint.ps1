$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('ars-fingerprint-test-'+[guid]::NewGuid().ToString('N'))
try {
  New-Item -ItemType Directory -Path $root | Out-Null
  Set-Content -LiteralPath (Join-Path $root 'server.cjs') -Value 'original'
  Get-ArsPreparedFingerprint $root | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $root '.ars-prepared-fingerprint.json')
  $null=Assert-ArsPreparedFingerprint $root
  Set-Content -LiteralPath (Join-Path $root 'server.cjs') -Value 'modified'
  $rejected=$false
  try { $null=Assert-ArsPreparedFingerprint $root } catch { $rejected=$true }
  if (-not $rejected) { throw 'Modified source accepted.' }
  Set-Content -LiteralPath (Join-Path $root 'server.cjs') -Value 'original'
  Set-Content -LiteralPath (Join-Path $root 'extra.txt') -Value 'extra'
  $rejected=$false
  try { $null=Assert-ArsPreparedFingerprint $root } catch { $rejected=$true }
  if (-not $rejected) { throw 'Added file accepted.' }
  Remove-Item -LiteralPath (Join-Path $root 'extra.txt')
  $null=Assert-ArsPreparedFingerprint $root
  Remove-Item -LiteralPath (Join-Path $root 'server.cjs')
  $rejected=$false
  try { $null=Assert-ArsPreparedFingerprint $root } catch { $rejected=$true }
  if (-not $rejected) { throw 'Missing file accepted.' }
  # Compare the optimized enumerator against the previous digest format
  # using nested paths, hidden files and empty directories.
  $compat=Join-Path $root 'compatibility'
  [void][IO.Directory]::CreateDirectory((Join-Path $compat 'nested/empty'))
  [IO.File]::WriteAllText((Join-Path $compat 'nested/file.txt'),'nested content')
  $hidden=Join-Path $compat 'hidden.txt'
  [IO.File]::WriteAllText($hidden,'hidden content')
  [IO.File]::SetAttributes($hidden,[IO.FileAttributes]::Hidden)
  $records=@(Get-ChildItem -LiteralPath $compat -Force -Recurse -File | ForEach-Object {
    $relative=$_.FullName.Substring($compat.Length+1).Replace('\','/')
    "$relative`t$($_.Length)`t$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())"
  })
  [Array]::Sort($records,[StringComparer]::Ordinal)
  $sha=[Security.Cryptography.SHA256]::Create()
  try {
    $expected=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($records -join "`n")))).Replace('-','').ToLowerInvariant()
  } finally {$sha.Dispose()}
  $actual=Get-ArsPreparedFingerprint $compat
  if ($actual.files -ne 2 -or $actual.digest -cne $expected) {throw 'Optimized fingerprint differs from legacy inventory.'}
  Get-ArsPreparedFingerprint $compat | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $compat '.ars-prepared-fingerprint.json')
  $null=Assert-ArsPreparedFingerprint $compat
  [IO.File]::SetAttributes($hidden,[IO.FileAttributes]::Normal)
  [IO.File]::WriteAllText($hidden,'hidden changed')
  $rejected=$false
  try {$null=Assert-ArsPreparedFingerprint $compat} catch {$rejected=$true}
  if (-not $rejected) {throw 'Same-length hidden file modification accepted.'}
  $scripts=Join-Path $root 'scripts'
  [void][IO.Directory]::CreateDirectory($scripts)
  $helper=Join-Path $scripts 'helper.ps1'
  [IO.File]::WriteAllText($helper,'original')
  $before=Get-ArsRecoveryToolsFingerprint $scripts
  [IO.File]::WriteAllText($helper,'modified')
  if ((Get-ArsRecoveryToolsFingerprint $scripts) -ceq $before) {throw 'Recovery modification undetected.'}
  [IO.File]::WriteAllText($helper,'original')
  if ((Get-ArsRecoveryToolsFingerprint $scripts) -cne $before) {throw 'Recovery fingerprint unstable.'}
  $writer=[IO.File]::Open($helper,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read)
  try {
    $rejected=$false
    try {$null=Get-ArsRecoveryToolsFingerprint $scripts} catch {$rejected=$true}
    if (-not $rejected) {throw 'Busy recovery file accepted.'}
  } finally {$writer.Dispose()}
  # Exercise concurrent directory batches and verify the exact same canonical
  # digest for one worker and eight workers, including holding a write handle.
  $parallelRoot=Join-Path $root 'parallel'
  [void][IO.Directory]::CreateDirectory($parallelRoot)
  for ($i=0;$i -lt 32;$i++) {
    $d=Join-Path $parallelRoot ('batch-'+$i)
    [void][IO.Directory]::CreateDirectory($d)
    for ($j=0;$j -lt 8;$j++) {[IO.File]::WriteAllText((Join-Path $d ('file-'+$j+'.txt')),('sample '+$i+':'+$j))}
  }
  $one=[ArsPreparedIntegrityV2]::Scan($parallelRoot,1)
  $eight=[ArsPreparedIntegrityV2]::Scan($parallelRoot,8)
  if ($one.Files -ne 256 -or $eight.Files -ne 256 -or $one.Digest -cne $eight.Digest) {throw 'Parallel canonical digest differs.'}
  $busy=Join-Path $parallelRoot 'batch-0/file-0.txt'
  $writer=[IO.File]::Open($busy,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  try {
    $rejected=$false
    try {$null=[ArsPreparedIntegrityV2]::Scan($parallelRoot,8)} catch {$rejected=$true}
    if (-not $rejected) {throw 'Parallel scan accepted an exclusively locked file.'}
  } finally {$writer.Dispose()}
  [IO.File]::WriteAllText($busy,'sample 0:9')
  if ([ArsPreparedIntegrityV2]::Scan($parallelRoot,8).Digest -ceq $one.Digest) {throw 'Parallel scan missed same-length modification.'}
  . (Join-Path $PSScriptRoot 'windows-publisher-source.ps1')
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $source=Join-Path $root 'publisher-source'
  $sourceScripts=Join-Path $source 'scripts'
  [void][IO.Directory]::CreateDirectory($sourceScripts)
  [IO.File]::WriteAllText((Join-Path $sourceScripts 'recover.ps1'),'original')
  [IO.File]::WriteAllText((Join-Path $source 'package.json'),'{"version":"1.2.3"}')
  $entry=Join-Path $sourceScripts 'writer-loss-restore-runner.mjs'
  [IO.File]::WriteAllText($entry,@'
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
if (process.env.NODE_OPTIONS || process.env.NODE_PATH) throw Error('Inherited loader');
writeFileSync(join(process.argv[2],'observation.txt'),process.argv[3]);
'@)
  $archive=Join-Path $root 'release.zip'
  $fixtureZip=[IO.Compression.ZipFile]::Open($archive,[IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($relative in @('package.json','scripts/recover.ps1','scripts/writer-loss-restore-runner.mjs')) {
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($fixtureZip,(Join-Path $source $relative),$relative)
    }
  } finally { $fixtureZip.Dispose() }
  $private=Join-Path $root 'private.pem'
  $public=Join-Path $root 'public.pem'
  $openssl=(Get-Command openssl.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  & $openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out $private
  if ($LASTEXITCODE -ne 0) {throw 'Test signing key generation failed.'}
  & $openssl pkey -in $private -pubout -out $public
  if ($LASTEXITCODE -ne 0) {throw 'Test trust key generation failed.'}
  $manifest=Join-Path $source '.ars-release-manifest.json'
  $signature=Join-Path $source '.ars-release-manifest.sig'
  [IO.File]::WriteAllText($manifest,(@{product='ARS Distributor';platform='windows';version='1.2.3';sha256=(Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress))
  & $openssl dgst -sha256 -sign $private -out $signature $manifest
  if ($LASTEXITCODE -ne 0) {throw 'Test signing failed.'}
  Copy-Item -LiteralPath $archive -Destination (Join-Path $source '.ars-release.zip')
  $review=Get-ArsPublisherSourceReview $source $public
  if (-not $review.publisherRecoveryScriptsVerified -or $review.executionAllowed) {throw 'Publisher source review failed.'}
  [IO.File]::WriteAllText((Join-Path $sourceScripts 'recover.ps1'),'modified')
  $rejected=$false
  try {$null=Get-ArsPublisherSourceReview $source $public} catch {$rejected=$true}
  if (-not $rejected) {throw 'Modified publisher recovery script accepted.'}
  [IO.File]::WriteAllText((Join-Path $sourceScripts 'recover.ps1'),'original')
  $runtime=Join-Path $root 'runtime'
  [void][IO.Directory]::CreateDirectory($runtime)
  $observation=Join-Path $runtime 'observation.txt'
  [IO.File]::WriteAllText($entry,'throw Error("Mutable release entry executed");')
  $confirmation='RUN ISOLATED INCIDENT RESTORE'
  $rejected=$false
  try {Invoke-ArsTrustedIncidentRestore $source $runtime $public ''} catch {$rejected=$true}
  if (-not $rejected -or [IO.File]::Exists($observation)) {throw 'Restore was not gated by confirmation.'}
  $savedNodeOptions=$env:NODE_OPTIONS
  $savedNodePath=$env:NODE_PATH
  try {
    $env:NODE_OPTIONS='--invalid-option'
    $env:NODE_PATH=$source
    Invoke-ArsTrustedIncidentRestore $source $runtime $public $confirmation
    if ($env:NODE_OPTIONS -cne '--invalid-option' -or $env:NODE_PATH -cne $source) {throw 'Caller environment changed.'}
  } finally {
    $env:NODE_OPTIONS=$savedNodeOptions
    $env:NODE_PATH=$savedNodePath
  }
  if ([IO.File]::ReadAllText($observation) -cne $confirmation) {throw 'Signed snapshot did not dispatch.'}
  [IO.File]::Delete($observation)
  [IO.File]::WriteAllText($signature,'invalid')
  $rejected=$false
  try {$null=Get-ArsPublisherSourceReview $source $public} catch {$rejected=$true}
  if (-not $rejected) {throw 'Invalid publisher signature accepted.'}
  $rejected=$false
  try {Invoke-ArsTrustedIncidentRestore $source $runtime $public $confirmation} catch {$rejected=$true}
  if (-not $rejected -or [IO.File]::Exists($observation)) {throw 'Invalid publisher signature permitted restore.'}
  [IO.File]::WriteAllText((Join-Path $scripts 'helper.pyc'),'unexpected')
  $rejected=$false
  try {$null=Get-ArsRecoveryToolsFingerprint $scripts} catch {$rejected=$true}
  if (-not $rejected) {throw 'Standalone bytecode accepted.'}
} finally { if(Test-Path -LiteralPath $root){Remove-Item -LiteralPath $root -Recurse -Force} }
