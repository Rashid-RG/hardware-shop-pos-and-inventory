# Native ARS window. The POS server remains the same verified local server.
function Get-ArsDesktopHost([string]$Project) {
 $base=Join-Path $Project 'installer-runtime\desktop-host'
 foreach ($name in @('ARS-Distributors.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')) {
  $item=Get-Item -LiteralPath (Join-Path $base $name) -Force -ErrorAction Stop
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid native ARS desktop host file.'}
 }
 $cursor=$base
 while ($cursor) {
  if ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Unexpected linked desktop host directory.'}
  $cursor=Split-Path -Parent $cursor
 }
 return (Join-Path $base 'ARS-Distributors.exe')
}
function Test-ArsDesktopRuntime([string]$Project) {
 $exe=Get-ArsDesktopHost $Project
 $probe=Start-Process -FilePath $exe -ArgumentList '--check-runtime' -Wait -PassThru
 return ($probe.ExitCode -eq 0)
}
function Open-ArsDesktopWindow([int]$ServerPid,[string]$StartedUtc,[switch]$RequireNewWindow) {
 if ($ServerPid -lt 1 -or $StartedUtc -cnotmatch '^[1-9][0-9]{0,18}$') {throw 'Managed desktop server identity required.'}
 $project=(Get-Location).Path
 # Setup still verifies WebView2. The actual host independently initializes
 # it and reports a runtime failure; no extra process probe on each launch.
 $exe=Get-ArsDesktopHost $project
 if ($RequireNewWindow) {
  # A previous native window must release its mutex after its exact
  # server exits. Never kill that window or accept a silent duplicate.
  $windowMutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSDesktopWindow')
  $owned=$false
  try {
   try {$owned=$windowMutex.WaitOne(10000)} catch [System.Threading.AbandonedMutexException] {$owned=$true}
   if (-not $owned) {throw 'The previous ARS window is still open. The new server was not forcibly stopped. Contact RS Nextward support.'}
  } finally {if ($owned) {$windowMutex.ReleaseMutex()};$windowMutex.Dispose()}
 }
 $process=Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -ArgumentList @([string]$ServerPid,$StartedUtc) -PassThru
 if ($process.WaitForExit(1000) -and ($RequireNewWindow -or $process.ExitCode -ne 0)) {throw 'ARS desktop window could not open.'}
}
