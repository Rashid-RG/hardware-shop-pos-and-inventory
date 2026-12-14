# Only the exact registered test installation can use the corrected toolkit.
function Assert-ArsManagedTestTransition {
 if (-not $ManagedTestTransition -or -not $MigrationReviewOnly -or $version -cne '1.0.30' -or $state -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor')) {throw 'Scoped managed test transition required.'}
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
  version='1.0.29'
  digest='69ad1ecaa70a84ac8c48ea94c7d9501cfea784150b3a15f78773a4fd7e555f6e'
  serverDigest='d563d5240680f2845d687caafca7f1d8ba73969358102d108a800eb3bc503f07'
  receiptDigest='b019b476c54e8caff3b78aad8510256f5b3242496f3e8eea69508cadb85a8683'
 }
}
