# Owner workstation only. Produces an unsigned internal acceptance EXE.
param([Parameter(Mandatory=$true)][string]$SourceZip,[Parameter(Mandatory=$true)][string]$DockerPayload,[Parameter(Mandatory=$true)][string]$OutputDirectory,[switch]$ConfirmAuthorizedInternalUse)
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
 & (Join-Path $PSScriptRoot 'package-windows-supervisor.ps1') -SourceZip $zip -OutputZip $payload -InternalDockerPayload $DockerPayload -ConfirmAuthorizedInternalUse
 # Legacy compiler uses a single PE resource. Fail closed rather than truncate.
 if ((Get-Item -LiteralPath $payload).Length -ge 1GB) {throw 'Payload exceeds conservative native compiler size limit; alternative packaging required.'}
 $exe=Join-Path $temp 'ARS-Distributors-Internal-Offline-Setup.exe'
 $csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
 & $csc /nologo /target:winexe /optimize+ "/out:$exe" "/resource:$payload,ARS.Payload.zip" /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll (Join-Path $PSScriptRoot 'windows-native-setup.cs')
 if ($LASTEXITCODE -ne 0) {throw 'Native compilation failed.'}
 $process=Start-Process -FilePath $exe -ArgumentList '--verify-payload' -Wait -PassThru
 if ($process.ExitCode -ne 0) {throw 'Native payload verification failed.'}
 $destination=Join-Path $out ([IO.Path]::GetFileName($exe))
 [IO.File]::Copy($exe,$destination,$false)
 ((Get-FileHash -LiteralPath $destination).Hash.ToLowerInvariant()+'  '+[IO.Path]::GetFileName($destination)) | Set-Content -Encoding ascii -LiteralPath ($destination+'.sha256')
 Write-Output 'Unsigned internal acceptance installer built. Do not publish. Physical offline testing and final signing required.'
} finally {Remove-Item -LiteralPath $temp -Recurse -Force}
