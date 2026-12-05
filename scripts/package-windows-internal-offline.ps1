# Owner workstation only. Produces an unsigned internal acceptance EXE.
param([Parameter(Mandatory=$true)][string]$SourceZip,[Parameter(Mandatory=$true)][string]$DockerPayload,[Parameter(Mandatory=$true)][string]$WebViewPayload,[Parameter(Mandatory=$true)][string]$OutputDirectory,[switch]$ConfirmAuthorizedInternalUse)
$ErrorActionPreference='Stop'
if (-not $ConfirmAuthorizedInternalUse -or $env:GITHUB_ACTIONS -eq 'true') {throw 'Authorized local internal use only.'}
$zip=(Get-Item -LiteralPath $SourceZip).FullName
$expected=((Get-Content -LiteralPath ($zip+'.sha256') -Raw).Trim() -split '\s+')[0]
if ($expected -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -LiteralPath $zip).Hash -ine $expected) {throw 'Source archive checksum mismatch.'}
$out=(Get-Item -LiteralPath $OutputDirectory).FullName
if (@(Get-ChildItem -LiteralPath $out -Force).Count -ne 0) {throw 'Select an empty output directory.'}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('ars-offline-native-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
 $payload=Join-Path $temp 'payload.zip'
 & (Join-Path $PSScriptRoot 'package-windows-supervisor.ps1') -SourceZip $zip -OutputZip $payload -InternalDockerPayload $DockerPayload -InternalWebViewPayload $WebViewPayload -ConfirmAuthorizedInternalUse
 $exe=Join-Path $temp 'ARS-Distributors-Internal-Offline-Setup.exe'
 & (Join-Path $PSScriptRoot 'build-windows-overlay.ps1') -Payload $payload -Exe $exe
 $destination=Join-Path $out ([IO.Path]::GetFileName($exe))
 [IO.File]::Copy($exe,$destination,$false)
 ((Get-FileHash -LiteralPath $destination).Hash.ToLowerInvariant()+'  '+[IO.Path]::GetFileName($destination)) | Set-Content -Encoding ascii -LiteralPath ($destination+'.sha256')
 Write-Output 'Unsigned internal acceptance installer built. Do not publish. Physical offline testing and final signing required.'
} finally {Remove-Item -LiteralPath $temp -Recurse -Force}
