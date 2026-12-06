# Assemble a self-contained, hash-pinned launcher from an already verified ZIP.
param([Parameter(Mandatory=$true)][string]$Payload,[Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
$payload=(Get-Item -LiteralPath $Payload).FullName
$exe=[IO.Path]::GetFullPath($Exe)
if (Test-Path -LiteralPath $exe) {throw 'Output already exists.'}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('ars-overlay-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
 $csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
 $meta=Join-Path $temp 'OfflinePayload.cs'
 $candidate=Join-Path $temp 'candidate.exe'
 $length=(Get-Item -LiteralPath $payload).Length
 $hash=(Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash.ToLowerInvariant()
 function Compile-Launcher([long]$offset) {
  [IO.File]::WriteAllText($meta,('internal static class OfflinePayload {{ public const long Offset={0}L; public const long Length={1}L; public const string Sha256="{2}"; }}' -f $offset,$length,$hash))
  & $csc /nologo /target:winexe /platform:x64 /optimize+ /define:ARS_OFFLINE_OVERLAY "/out:$candidate" /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll (Join-Path $PSScriptRoot 'windows-native-setup.cs') $meta
  if ($LASTEXITCODE -ne 0) {throw 'Native compilation failed.'}
 }
 Compile-Launcher 0
 $offset=(Get-Item -LiteralPath $candidate).Length
 Compile-Launcher $offset
 if ((Get-Item -LiteralPath $candidate).Length -ne $offset) {throw 'Launcher size changed during pinning.'}
 $input=[IO.File]::OpenRead($payload)
 try {
  $output=[IO.File]::Open($candidate,[IO.FileMode]::Append,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$input.CopyTo($output)} finally {$output.Dispose()}
 } finally {$input.Dispose()}
 $process=Start-Process -FilePath $candidate -ArgumentList '--verify-payload' -Wait -PassThru
 if ($process.ExitCode -ne 0) {throw 'Native payload verification failed.'}
 $extraction=Start-Process -FilePath $candidate -ArgumentList '--test-extraction' -Wait -PassThru
 if ($extraction.ExitCode -ne 0) {throw 'Native payload extraction test failed.'}
 [IO.File]::Copy($candidate,$exe,$false)
} finally {Remove-Item -LiteralPath $temp -Recurse -Force}
