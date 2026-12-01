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
 $records=Get-Content -LiteralPath $manifest -Raw|ConvertFrom-Json
 $record=$records.PSObject.Properties[$relative]
 if (-not $record -or $record.Value.sha256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $record.Value.sha256) {throw 'Bundled backup utility integrity verification failed.'}
 return $exe
}
