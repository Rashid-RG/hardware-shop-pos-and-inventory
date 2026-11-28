# Optional Node MSI embedded in the verified native setup payload.
# No installation or network access occurs during this preflight.
function Get-ArsOfflineNodeInstaller([string]$ReleaseRoot) {
 $runtime=Join-Path $ReleaseRoot 'installer-runtime'
 $msi=Join-Path $runtime 'node-windows-x64.msi'
 $checksum=Join-Path $runtime 'node-windows-x64.sha256'
 if (-not (Test-Path -LiteralPath $msi) -and -not (Test-Path -LiteralPath $checksum)) { return $null }
 if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'Bundled Node.js requires Windows x64.' }
 foreach ($file in @($runtime,$msi,$checksum)) {
  $item=Get-Item -LiteralPath $file -ErrorAction Stop
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected offline runtime path rejected.' }
 }
 if (-not (Test-Path -LiteralPath $msi -PathType Leaf) -or -not (Test-Path -LiteralPath $checksum -PathType Leaf)) { throw 'Incomplete bundled Node.js installer.' }
 $expected=(Get-Content -LiteralPath $checksum -Raw).Trim()
 if ($expected -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $msi -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected) { throw 'Bundled Node.js checksum mismatch.' }
 # Require Windows trust validation in addition to the enclosing release integrity.
 # Fail closed if offline certificate validation cannot establish trust.
 $signature=Get-AuthenticodeSignature -LiteralPath $msi
 if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate -or $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -cne 'OpenJS Foundation') { throw 'Bundled Node.js publisher signature could not be verified.' }
 return $msi
}
