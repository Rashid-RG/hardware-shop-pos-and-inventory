# Only the exact registered test installation can use the corrected toolkit.
function Assert-ArsManagedTestTransition {
 if (-not $ManagedTestTransition -or -not $MigrationReviewOnly -or $version -cne '1.0.27' -or $state -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor')) {throw 'Scoped managed test transition required.'}
 $reg=Join-Path $state 'runtime-registration.json'
 $db=Join-Path $control 'database-binding.json'
 foreach ($p in @($reg,$db)) {
  Assert-ArsPlainPath $p
  $item=Get-Item -LiteralPath $p -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Managed test scope evidence invalid.'}
 }
 $pair=(Get-FileHash -LiteralPath $reg -Algorithm SHA256).Hash.ToLowerInvariant()+':'+(Get-FileHash -LiteralPath $db -Algorithm SHA256).Hash.ToLowerInvariant()
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$fingerprint=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($pair))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
 if ($fingerprint -cne 'f4247412b67bdee7abe6114c8dec473dd3d6c1df73f3c1cf7915dc64562fbf88') {throw 'Managed test fingerprint differs.'}
}

# These pins must match the independently enforced coordinator policy.
function Get-ArsManagedTestPreviousPolicy {
 return [ordered]@{
  version='1.0.25'
  digest='4e093e28cbfc10d847d91912b900d65a35ee606c83e008e7d6d769b6405b21a1'
  serverDigest='d13d733c06614d905ab40a795abb7115357351969a0c74c40d8aa66bdb8fcd77'
  receiptDigest='bc29bb2eff7d52f7035153bcfc148e34684b9a53d1e3952104fa25c1b2d23c53'
 }
}
