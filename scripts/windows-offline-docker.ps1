# Optional Docker Desktop installer in the verified native setup payload.
function Get-ArsOfflineDockerInstaller([string]$ReleaseRoot) {
 $runtime=Join-Path $ReleaseRoot 'installer-runtime'
 $exe=Join-Path $runtime 'docker-desktop-windows-x64.exe'
 $checksum=Join-Path $runtime 'docker-desktop-windows-x64.sha256'
 if (-not (Test-Path -LiteralPath $exe) -and -not (Test-Path -LiteralPath $checksum)) { return $null }
 if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'Bundled Docker Desktop requires Windows x64.' }
 foreach ($file in @($runtime,$exe,$checksum)) {
  $item=Get-Item -LiteralPath $file -ErrorAction Stop
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected Docker payload rejected.' }
 }
 if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or -not (Test-Path -LiteralPath $checksum -PathType Leaf)) { throw 'Incomplete bundled Docker installer.' }
 $expected=(Get-Content -LiteralPath $checksum -Raw).Trim()
 if ($expected -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected) { throw 'Bundled Docker checksum mismatch.' }
 $signature=Get-AuthenticodeSignature -LiteralPath $exe
 if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate -or $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -cne 'Docker Inc') { throw 'Bundled Docker publisher signature could not be verified.' }
 return $exe
}
function Invoke-ArsOfflineDockerInstall([string]$ReleaseRoot) {
 $exe=Get-ArsOfflineDockerInstaller $ReleaseRoot
 if (-not $exe) { throw 'Verified bundled Docker installer is missing.' }
 # Do not accept publisher terms silently or change an existing Docker installation.
 $process=Start-Process -FilePath $exe -ArgumentList 'install' -PassThru
 try {
  while (-not $process.WaitForExit(100)) { [Windows.Forms.Application]::DoEvents() }
  if ($process.ExitCode -notin @(0,3010)) { throw ('Bundled Docker installation did not complete: '+$process.ExitCode) }
 } finally { $process.Dispose() }
}
