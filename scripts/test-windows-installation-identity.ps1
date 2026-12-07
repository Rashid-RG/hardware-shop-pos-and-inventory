$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ars-identity-ci-'+[guid]::NewGuid().ToString('N'))
$project=Join-Path $fixture 'app'
$state=Join-Path $fixture 'state'
try {
 foreach ($p in @($state,(Join-Path $project 'dist'),(Join-Path $project 'scripts'),(Join-Path $project 'uploads'))) {[void][IO.Directory]::CreateDirectory($p)}
 $manifest=[ordered]@{}
 foreach ($name in @('package.json','package-lock.json','PILOT-RELEASE.json','scripts/setup-wizard.ps1','Launch-Hardware-POS.vbs','dist/server.cjs','dist/index.html')) {
  $path=Join-Path $project $name
  [IO.File]::WriteAllText($path,'fixture')
  if (-not $name.StartsWith('dist/')) {$manifest[$name]=@{sha256=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()}}
 }
 [IO.File]::WriteAllText((Join-Path $project 'PILOT-FILES.json'),($manifest|ConvertTo-Json -Depth 4))
 # Compare the optimized implementation against the original exact digest
 # on binary files, empty files, nested dependencies and runtime exclusions.
 $nested=Join-Path $project 'node_modules\identity-fixture\nested'
 [void][IO.Directory]::CreateDirectory($nested)
 [IO.File]::WriteAllBytes((Join-Path $nested 'binary.bin'),[byte[]](0,1,2,127,128,254,255))
 [IO.File]::WriteAllBytes((Join-Path $nested 'empty.bin'),[byte[]]@())
 $reference=New-Object 'System.Collections.Generic.List[string]'
 $pending=New-Object 'System.Collections.Generic.Queue[string]'
 $pending.Enqueue($project)
 while ($pending.Count) {
  foreach ($item in Get-ChildItem -LiteralPath ($pending.Dequeue()) -Force -ErrorAction Stop) {
   $relative=$item.FullName.Substring($project.Length+1).Replace('\','/')
   if ($relative -in @('.env.local','uploads','backups')) {continue}
   if ($item.PSIsContainer) {$reference.Add('D|'+$relative);$pending.Enqueue($item.FullName)}
   else {
    $expected=(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
    if ((Get-ArsIdentityFileHash $item.FullName) -cne $expected) {throw 'Optimized identity file hash differs.'}
    $reference.Add('F|'+$relative+'|'+$item.Length+'|'+$expected)
   }
  }
 }
 $referenceLines=$reference.ToArray()
 [Array]::Sort($referenceLines,[StringComparer]::Ordinal)
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$expectedDigest=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($referenceLines -join [char]10)))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
 $optimized=Get-ArsInstallationIdentity $project $state
 if ($optimized.applicationTreeDigest -cne $expectedDigest -or $optimized.entryCount -ne $referenceLines.Length -or $optimized.packageManifestDigest -cne (Get-FileHash -LiteralPath (Join-Path $project 'PILOT-FILES.json') -Algorithm SHA256).Hash) {throw 'Optimized installation identity differs from original algorithm.'}
 Write-ArsInstallationIdentity $project $state
 [IO.File]::WriteAllText((Join-Path $project 'uploads/sample.txt'),'business fixture')
 $result=Review-ArsInstallationIdentity $project $state
 if (-not $result.installationIdentityMatched -or $result.applicationRemovalAllowed) {throw 'Invalid identity result.'}
 $binary=Join-Path $nested 'binary.bin'
 [IO.File]::WriteAllBytes($binary,[byte[]](0,1,2,127,128,254,253))
 $blocked=$false
 try {Review-ArsInstallationIdentity $project $state|Out-Null} catch {$blocked=$true}
 if (-not $blocked) {throw 'Same-length dependency change not detected.'}
 [IO.File]::WriteAllBytes($binary,[byte[]](0,1,2,127,128,254,255))
 $result=Review-ArsInstallationIdentity $project $state
 if (-not $result.installationIdentityMatched) {throw 'Original bytes should reproduce the identity.'}
 [IO.File]::WriteAllText((Join-Path $project 'unrelated.txt'),'retain')
 $blocked=$false
 try {Review-ArsInstallationIdentity $project $state|Out-Null} catch {$blocked=$true}
 if (-not $blocked) {throw 'Unexpected file not detected.'}
} finally {if ([IO.Directory]::Exists($fixture)) {Remove-Item -LiteralPath $fixture -Recurse -Force}}
