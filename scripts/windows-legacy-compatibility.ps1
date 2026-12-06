# Owner-side diagnostic only. Never run unverified executables or modify installed files.
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
function Get-ArsLegacyCompatibility([string]$Project) {
 $ErrorActionPreference='Stop'
 $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 foreach ($path in @($Project,$state)) {Assert-ArsPlainPath $path}
 $Project=[IO.Path]::GetFullPath($Project)
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $null=Review-ArsInstallationIdentity $Project $state
 $package=Get-Content -LiteralPath (Join-Path $Project 'package.json') -Raw|ConvertFrom-Json
 if ($package.version -cne '1.0.2') {throw 'This diagnostic is only for installed version 1.0.2.'}
 $release=Get-Content -LiteralPath (Join-Path $Project 'PILOT-RELEASE.json') -Raw|ConvertFrom-Json
 if ($release.commit -cnotmatch '^84f322d75e5d[a-f0-9]{28}$') {throw 'Unrecognized legacy build.'}
 $trust=Join-Path $state 'release-signing-public.pem'
 Assert-ArsPlainPath $trust
 $node=Resolve-ArsPlainNodeExecutable
 $npm=Join-Path (Split-Path -Parent $node) 'npm.cmd'
 Assert-ArsPlainPath $npm
 if (-not (Test-Path -LiteralPath $npm -PathType Leaf)) {throw 'Matching npm is missing.'}
 $opensslPaths=@()
 foreach ($dir in @($env:ProgramFiles,[Environment]::GetEnvironmentVariable('ProgramFiles(x86)'))) {
  if (-not $dir) {continue}
  foreach ($relative in @('Git\usr\bin\openssl.exe','Git\mingw64\bin\openssl.exe','OpenSSL-Win64\bin\openssl.exe')) {
   $file=Join-Path $dir $relative
   if (Test-Path -LiteralPath $file -PathType Leaf) {
    try {
     Assert-ArsPlainPath $file
     $signature=Get-AuthenticodeSignature -LiteralPath $file
     $opensslPaths+= [pscustomobject]@{path=$file;sha256=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant();authenticodeStatus=[string]$signature.Status}
    } catch {}
   }
  }
 }
 $matches=@(Get-Command openssl.exe -CommandType Application -All -ErrorAction SilentlyContinue)
 [pscustomobject]@{schema=1;kind='windows-legacy-compatibility-review';version=$package.version;commit=$release.commit;installationIdentityMatched=$true;node=$node;npm=$npm;opensslPathCount=$matches.Count;opensslCandidates=$opensslPaths;candidateExecutionAllowed=$false;installationChanged=$false;activationAllowed=$false}
}
