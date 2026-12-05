# Owner-supplied Microsoft Evergreen standalone x64 installer.
# The enclosing verified release and the publisher signature must both pass.
function Get-ArsOfflineWebViewInstaller([string]$ReleaseRoot) {
 $runtime=Join-Path $ReleaseRoot 'installer-runtime'
 $exe=Join-Path $runtime 'webview2-standalone-windows-x64.exe'
 $checksum=Join-Path $runtime 'webview2-standalone-windows-x64.sha256'
 if (-not (Test-Path -LiteralPath $exe) -and -not (Test-Path -LiteralPath $checksum)) {return $null}
 if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {throw 'Bundled WebView2 requires Windows x64.'}
 foreach ($file in @($runtime,$exe,$checksum)) {
  $item=Get-Item -LiteralPath $file -ErrorAction Stop
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Redirected WebView2 payload rejected.'}
 }
 if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or -not (Test-Path -LiteralPath $checksum -PathType Leaf)) {throw 'Incomplete bundled WebView2 installer.'}
 # Reject the small online bootstrapper; only the full standalone package is supported.
 if ((Get-Item -LiteralPath $exe).Length -lt 40MB) {throw 'Full Microsoft WebView2 standalone installer required, not the online bootstrapper.'}
 $expected=(Get-Content -LiteralPath $checksum -Raw).Trim()
 if ($expected -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected) {throw 'Bundled WebView2 checksum mismatch.'}
 $signature=Get-AuthenticodeSignature -LiteralPath $exe
 if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate -or $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -cne 'Microsoft Corporation') {throw 'Bundled WebView2 publisher signature could not be verified.'}
 return $exe
}
function Invoke-ArsOfflineWebViewInstall([string]$ReleaseRoot) {
 $exe=Get-ArsOfflineWebViewInstaller $ReleaseRoot
 if (-not $exe) {throw 'Verified bundled WebView2 installer is missing.'}
 $process=Start-Process -FilePath $exe -ArgumentList '/install' -PassThru
 try {
  while (-not $process.WaitForExit(100)) {[Windows.Forms.Application]::DoEvents()}
  if ($process.ExitCode -notin @(0,3010)) {throw ('Bundled WebView2 installation did not complete: '+$process.ExitCode)}
 } finally {$process.Dispose()}
}
