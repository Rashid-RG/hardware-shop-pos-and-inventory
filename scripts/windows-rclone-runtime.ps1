# Read-only verification. Do not modify PATH, global software or rclone config.
function Get-ArsBundledRclone([string]$ProjectRoot) {
 $root=[IO.Path]::GetFullPath($ProjectRoot)
 $relative='installer-runtime/rclone-windows-x64/rclone.exe'
 $manifest=Join-Path $root 'PILOT-FILES.json'
 $exe=Join-Path $root $relative
 foreach ($file in @($root,(Join-Path $root 'installer-runtime'),(Split-Path -Parent $exe),$manifest,$exe)) {
  $item=Get-Item -LiteralPath $file -Force -ErrorAction Stop
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Redirected bundled backup utility path rejected.'}
 }
 $manifestInfo=Get-Item -LiteralPath $manifest -Force
 if ($manifestInfo.PSIsContainer -or $manifestInfo.Length -lt 1 -or $manifestInfo.Length -gt 16777216) {throw 'Invalid backup utility manifest.'}
 $records=Get-Content -LiteralPath $manifest -Raw|ConvertFrom-Json
 foreach ($name in @('rclone.exe','COPYING','README.txt')) {
  $member='installer-runtime/rclone-windows-x64/'+$name
  $file=Join-Path $root $member
  $record=$records.PSObject.Properties[$member]
  $info=Get-Item -LiteralPath $file -Force -ErrorAction Stop
  if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -lt 1 -or $info.Length -gt 200MB -or -not $record -or $record.Value.sha256 -cnotmatch '^[a-f0-9]{64}
}
 -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $record.Value.sha256) {throw 'Bundled backup utility integrity verification failed.'}
 }
 return $exe
}
