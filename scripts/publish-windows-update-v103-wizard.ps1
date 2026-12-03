# Publish only the exact signed V1.0.3 Windows release. No private key needed.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$title='RS Nextward | Publish ARS Update'
$commit='530fee6c42c7a669b59b2c950bf2a1ee6f00e9ae'
$feedBase='b568a6743530a69fbd49e8a07f2bdad9baac8dd6'
$branch='ars-production-update-feed'
$stage='Select signed update folder'
$work=$null
function Invoke-Checked([string]$program,[string[]]$arguments) {
 & $program @arguments
 if ($LASTEXITCODE -ne 0) {throw "$stage failed (exit $LASTEXITCODE)."}
}
try {
 $folder=New-Object Windows.Forms.FolderBrowserDialog
 try {
  $folder.Description='Select ARS-Update-1.0.3-Signed (public update files only)'
  if ($folder.ShowDialog() -ne 'OK') {return}
  $feed=$folder.SelectedPath
 } finally {$folder.Dispose()}
 $stage='Locate local tools'
 $git=Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 $python=Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 $openssl=Get-Command openssl.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 if (-not $git -or -not $python) {throw 'Git and Python launcher are required.'}
 if (-not $openssl) {
  $d=New-Object Windows.Forms.OpenFileDialog
  try {
   $d.Title='Select existing OpenSSL executable';$d.Filter='OpenSSL|openssl.exe';$d.CheckFileExists=$true
   if ($d.ShowDialog() -ne 'OK') {return}
   $opensslPath=$d.FileName
  } finally {$d.Dispose()}
 } else {$opensslPath=$openssl.Source}
 $env:PATH=(Split-Path -Parent $opensslPath)+';'+(Split-Path -Parent $git.Source)+';'+$env:PATH
 $stage='Fetch exact application and current production feed'
 $work=Join-Path ([IO.Path]::GetTempPath()) ('ars-publish-'+[guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($work)
 Invoke-Checked $git.Source @('init','--quiet',$work)
 Invoke-Checked $git.Source @('-C',$work,'remote','add','origin','https://github.com/Rashid-RG/hardware-shop-pos-and-inventory.git')
 Invoke-Checked $git.Source @('-C',$work,'fetch','--depth=1','origin',$commit)
 Invoke-Checked $git.Source @('-C',$work,'fetch','--depth=1','origin',('refs/heads/'+$branch))
 $current=[string](& $git.Source -C $work rev-parse FETCH_HEAD)
 if ($LASTEXITCODE -ne 0 -or $current.Trim() -cne $feedBase) {throw 'Production feed changed since review. Do not overwrite it.'}
 Invoke-Checked $git.Source @('-C',$work,'-c','core.hooksPath=NUL','checkout','--detach',$commit)
 $public=Join-Path $work 'release-trust\release-signing-public.pem'
 $stage='Verify publisher trust'
 $pem=[IO.File]::ReadAllText($public)
 $der=[Convert]::FromBase64String(($pem -replace '-----BEGIN PUBLIC KEY-----','' -replace '-----END PUBLIC KEY-----','' -replace '\s',''))
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$fp=[BitConverter]::ToString($sha.ComputeHash($der)).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
 if ($fp -cne '5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6') {throw 'Publisher trust mismatch.'}
 $stage='Verify signatures and prepare publication commit'
 Push-Location -LiteralPath $work
 try {
  $env:GIT_AUTHOR_NAME='RS Nextward Release'
  $env:GIT_COMMITTER_NAME='RS Nextward Release'
  $env:GIT_AUTHOR_EMAIL='rsnextward@gmail.com'
  $env:GIT_COMMITTER_EMAIL='rsnextward@gmail.com'
  $raw=@(& $python.Source -3 (Join-Path $work 'scripts\prepare-update-publication.py') --feed $feed --approved-commit $commit --feed-base $feedBase --public-key $public --windows-only)
  if ($LASTEXITCODE -ne 0) {throw 'Publication verification failed.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($result.version -cne '1.0.3' -or $result.releaseCommit -cne $commit -or $result.feedBase -cne $feedBase -or $result.publicationCommit -cnotmatch '^[a-f0-9]{40}$') {throw 'Publication receipt mismatch.'}
  $publication=[string]$result.publicationCommit
  if ([Windows.Forms.MessageBox]::Show("Verified signed Windows 1.0.3 update. Publish to the production feed branch? Older Mint assets remain unchanged. Live activation remains locked.",$title,'OKCancel','Question') -ne 'OK') {return}
  $stage='Push verified fast-forward publication'
  Invoke-Checked $git.Source @('push','origin',($publication+':refs/heads/'+$branch))
  $stage='Verify remote publication'
  $remote=@(& $git.Source ls-remote origin ('refs/heads/'+$branch))
  if ($LASTEXITCODE -ne 0 -or $remote.Count -ne 1 -or ($remote[0] -split '\s+')[0] -cne $publication) {throw 'Remote verification incomplete. Check branch before retrying.'}
 } finally {Pop-Location}
 [void][Windows.Forms.MessageBox]::Show("Signed feed pushed and verified on GitHub."+[Environment]::NewLine+"Publication commit: $publication"+[Environment]::NewLine+'Render deployment and online verification still required.',$title,'OK','Information')
} catch {
 [void][Windows.Forms.MessageBox]::Show(('Stage: '+$stage+[Environment]::NewLine+'Line: '+$_.InvocationInfo.ScriptLineNumber+[Environment]::NewLine+$_.Exception.Message),$title,'OK','Error')
 exit 1
} finally {
 if ($work -and (Test-Path -LiteralPath $work)) {Remove-Item -LiteralPath $work -Recurse -Force}
}
