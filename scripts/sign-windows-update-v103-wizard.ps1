# Owner-only V1.0.3 signing tool. No publication or live activation.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.IO.Compression.FileSystem
$title='RS Nextward | Sign ARS Update'
$commit='530fee6c42c7a669b59b2c950bf2a1ee6f00e9ae'
$version='1.0.3'
$runId='47151018220'
$stage='Initialize'
function Pick-File([string]$caption,[string]$filter) {
 $d=New-Object Windows.Forms.OpenFileDialog
 try {
  $d.Title=$caption; $d.Filter=$filter; $d.CheckFileExists=$true
  if ($d.ShowDialog() -ne 'OK') {throw [OperationCanceledException]::new()}
  return $d.FileName
 } finally {$d.Dispose()}
}
function Find-Program([string]$name) {
 $cmd=Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 if ($cmd) {return [string]$cmd.Source}
 return (Pick-File "Select existing $name" "$name|$name")
}
function Invoke-Checked([string]$program,[string[]]$arguments) {
 & $program @arguments
 if ($LASTEXITCODE -ne 0) {throw "$stage failed (exit $LASTEXITCODE)."}
}
$work=$null
try {
 $stage='Verify approved CI run'
 $base='https://api.github.com/repos/Rashid-RG/hardware-shop-pos-and-inventory/actions/runs/'+$runId
 $headers=@{'Accept'='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28';'User-Agent'='RS-Nextward-Update-Signer'}
 $run=Invoke-RestMethod -Uri $base -Headers $headers
 if ($run.status -cne 'completed' -or $run.conclusion -cne 'success' -or $run.name -cne 'Hardware POS checks' -or $run.head_branch -cne 'codex/v8-update-development' -or $run.head_repository.full_name -cne 'Rashid-RG/hardware-shop-pos-and-inventory' -or $run.head_sha -cne $commit) {throw 'Approved CI run identity or successful status mismatch.'}
 $response=Invoke-RestMethod -Uri ($base+'/artifacts?per_page=100') -Headers $headers
 $artifacts=@($response.artifacts | Where-Object {$_.name -ceq 'ars-windows-update-native-components' -and -not $_.expired})
 $outerDigest='d64362525e54ad2d6e053b488e25e73d9847706b53c92e68276f07d20b18de18'
 if ($artifacts.Count -ne 1 -or [string]$artifacts[0].digest -cne ('sha256:'+$outerDigest)) {throw 'Approved native CI artifact missing or digest differs.'}
 if ([Windows.Forms.MessageBox]::Show("Prepare signed Windows update $version from CI $runId. This does not publish, install or approve live activation.",$title,'OKCancel','Information') -ne 'OK') {return}
 $stage='Select and verify original CI ZIP'
 $outer=Pick-File 'Select original ars-windows-update-native-components GitHub artifact ZIP' 'ZIP archive (*.zip)|*.zip'
 if ((Get-FileHash -LiteralPath $outer -Algorithm SHA256).Hash.ToLowerInvariant() -cne $outerDigest) {throw 'Original GitHub artifact ZIP checksum mismatch. Select the outer downloaded ZIP, not the extracted inner ZIP.'}
 $stage='Select and verify rclone ZIP'
 $rclone=Pick-File 'Select rclone-v1.76.0-windows-amd64.zip' 'ZIP archive (*.zip)|*.zip'
 if ((Get-FileHash -LiteralPath $rclone -Algorithm SHA256).Hash.ToLowerInvariant() -cne '8b4fd2737ade4e70c057ef4a49deb7cffe94b0fb9d7587c189d149823f21a1dc') {throw 'Pinned rclone archive checksum mismatch.'}
 $stage='Select local signing tools'
 $git=Find-Program 'git.exe'
 $python=Find-Program 'py.exe'
 $openssl=Find-Program 'openssl.exe'
 $env:PATH=(Split-Path -Parent $openssl)+';'+(Split-Path -Parent $git)+';'+$env:PATH
 $stage='Choose output folder'
 $folder=New-Object Windows.Forms.FolderBrowserDialog
 try {
  $folder.Description='Choose where to save signed Windows update files'
  if ($folder.ShowDialog() -ne 'OK') {return}
  $output=Join-Path $folder.SelectedPath 'ARS-Update-1.0.3-Signed'
 } finally {$folder.Dispose()}
 if (Test-Path -LiteralPath $output) {throw 'Output already exists. Choose another parent folder; existing files will not be replaced.'}
 $work=Join-Path ([IO.Path]::GetTempPath()) ('ars-update-sign-'+[guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($work)
 $stage='Extract verified CI components'
 $zip=[IO.Compression.ZipFile]::OpenRead($outer)
 try {
  $nativeEntries=@($zip.Entries | Where-Object {$_.FullName -ceq 'windows-native-components.zip'})
  $hashEntries=@($zip.Entries | Where-Object {$_.FullName -ceq 'windows-native-components.zip.sha256'})
  if ($nativeEntries.Count -ne 1 -or $hashEntries.Count -ne 1 -or $zip.Entries.Count -ne 2 -or $nativeEntries[0].Length -lt 1 -or $nativeEntries[0].Length -gt 100MB -or $hashEntries[0].Length -lt 64 -or $hashEntries[0].Length -gt 1024) {throw 'Unexpected CI artifact inventory.'}
  $native=Join-Path $work 'windows-native-components.zip'
  [IO.Compression.ZipFileExtensions]::ExtractToFile($nativeEntries[0],$native,$false)
  $reader=New-Object IO.StreamReader($hashEntries[0].Open())
  try {$checksumText=$reader.ReadToEnd()} finally {$reader.Dispose()}
  if ($checksumText -cnotmatch '^([a-f0-9]{64})\s+windows-native-components\.zip\s*$') {throw 'Invalid inner CI checksum.'}
  $nativeDigest=$Matches[1]
  if ((Get-FileHash -LiteralPath $native -Algorithm SHA256).Hash.ToLowerInvariant() -cne $nativeDigest) {throw 'Inner CI archive checksum mismatch.'}
 } finally {$zip.Dispose()}
 $stage='Checkout exact verified source'
 $checkout=Join-Path $work 'source'
 Write-Host 'Downloading exact approved Git commit...'
 Invoke-Checked $git @('init','--quiet',$checkout)
 Invoke-Checked $git @('-C',$checkout,'remote','add','origin','https://github.com/Rashid-RG/hardware-shop-pos-and-inventory.git')
 Invoke-Checked $git @('-C',$checkout,'fetch','--depth=1','origin',$commit)
 Invoke-Checked $git @('-C',$checkout,'-c','core.hooksPath=NUL','checkout','--detach',$commit)
 $head=[string](& $git -C $checkout rev-parse HEAD)
 if ($LASTEXITCODE -ne 0 -or $head.Trim() -cne $commit) {throw 'Checked-out source differs from approved release.'}
 $public=Join-Path $checkout 'release-trust\release-signing-public.pem'
 $stage='Verify committed publisher public key'
 $pem=[IO.File]::ReadAllText($public)
 $der=[Convert]::FromBase64String(($pem -replace '-----BEGIN PUBLIC KEY-----','' -replace '-----END PUBLIC KEY-----','' -replace '\s',''))
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$fp=[BitConverter]::ToString($sha.ComputeHash($der)).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
 if ($fp -cne '5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6') {throw 'Publisher key fingerprint mismatch.'}
 $stage='Verify native component receipt'
 Invoke-Checked $python @('-3',(Join-Path $checkout 'scripts\verify-windows-update-native-artifact.py'),'--archive',$native,'--sha256',$nativeDigest,'--commit',$commit,'--version',$version)
 $stage='Choose private signing key'
 $private=Pick-File 'Select your encrypted private signing key (stays local)' 'PEM key (*.pem)|*.pem'
 $stage='Sign and verify update feed'
 Write-Host 'Enter your private key passphrase when OpenSSL requests it.'
 Push-Location -LiteralPath $checkout
 try {
  Invoke-Checked $python @('-3',(Join-Path $checkout 'scripts\prepare-update-feed.py'),'--commit',$commit,'--version',$version,'--private-key',$private,'--public-key',$public,'--output',$output,'--windows-rclone-archive',$rclone,'--windows-native-archive',$native,'--windows-native-sha256',$nativeDigest,'--windows-only')
 } finally {Pop-Location}
 $stage='Review signed output'
 $record=Get-Content -LiteralPath (Join-Path $output 'release-record.json') -Raw | ConvertFrom-Json
 if ($record.commit -cne $commit -or $record.version -cne $version -or $record.published -ne $false -or $record.liveUpdatesApproved -ne $false -or @($record.platforms).Count -ne 1 -or $record.platforms[0] -cne 'windows') {throw 'Signed release record mismatch.'}
 [void][Windows.Forms.MessageBox]::Show("Signed Windows update verified. Saved to: $output"+[Environment]::NewLine+"Not published. Live activation remains locked.",$title,'OK','Information')
 Start-Process explorer.exe -ArgumentList ('"'+$output+'"')
} catch [OperationCanceledException] {return}
catch {
 [void][Windows.Forms.MessageBox]::Show(('Stage: '+$stage+[Environment]::NewLine+'Line: '+$_.InvocationInfo.ScriptLineNumber+[Environment]::NewLine+$_.Exception.Message),$title,'OK','Error')
 exit 1
} finally {
 if ($work -and (Test-Path -LiteralPath $work)) {Remove-Item -LiteralPath $work -Recurse -Force}
}
