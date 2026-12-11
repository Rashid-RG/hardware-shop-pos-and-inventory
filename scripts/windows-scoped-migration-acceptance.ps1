# Scoped test installation fingerprint; production approval remains independent.
function Assert-ScopedMigrationAcceptance {
  if (-not $MigrationAcceptanceOnly -or -not $executeMigration -or $version -cne '1.0.17' -or $state -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor')) {throw 'Scoped Windows acceptance installation required.'}
  $reg=Join-Path $state 'runtime-registration.json'
  $db=Join-Path $control 'database-binding.json'
  foreach ($p in @($reg,$db)) {
    Assert-ArsPlainPath $p
    $item=Get-Item -LiteralPath $p -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Scoped acceptance evidence invalid.'}
  }
  $pair=(Get-FileHash -LiteralPath $reg -Algorithm SHA256).Hash.ToLowerInvariant()+':'+(Get-FileHash -LiteralPath $db -Algorithm SHA256).Hash.ToLowerInvariant()
  $sha=[Security.Cryptography.SHA256]::Create()
  try {$fingerprint=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($pair))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
  if ($fingerprint -cne 'f4247412b67bdee7abe6114c8dec473dd3d6c1df73f3c1cf7915dc64562fbf88') {throw 'Scoped Windows acceptance fingerprint differs.'}
}
