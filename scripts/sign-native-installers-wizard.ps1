# Owner-only graphical signing wizard. No publication or installation.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName Microsoft.VisualBasic
$ErrorActionPreference='Stop'
$title='RS Nextward | Installer Signing'
function Pick-File($caption,$filter) {
 $d=New-Object Windows.Forms.OpenFileDialog
 try {
  $d.Title=$caption; $d.Filter=$filter; $d.CheckFileExists=$true
  if ($d.ShowDialog() -ne 'OK') { throw [OperationCanceledException]::new() }
  return $d.FileName
 } finally { $d.Dispose() }
}
$work=$null
$stage='CI verification'
try {
 $public=Join-Path (Split-Path -Parent $PSScriptRoot) 'release-trust\release-signing-public.pem'
 $runId=[Microsoft.VisualBasic.Interaction]::InputBox('Enter the successful Hardware POS checks GitHub Actions run ID. Use only the final reviewed release candidate.','RS Nextward | Verify CI')
 if (-not $runId) {return}
 if ($runId -cnotmatch '^[0-9]{1,20}$') {throw 'Invalid CI run identifier.'}
 $base='https://api.github.com/repos/Rashid-RG/hardware-shop-pos-and-inventory/actions/runs/'+$runId
 $headers=@{'Accept'='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28';'User-Agent'='RS-Nextward-Installer-Signer'}
 $run=Invoke-RestMethod -Uri $base -Headers $headers
 if ($run.status -cne 'completed' -or $run.conclusion -cne 'success' -or $run.name -cne 'Hardware POS checks' -or $run.head_branch -cnotin @('codex/shop-opening-pilot','codex/v8-update-development') -or $run.head_repository.full_name -cne 'Rashid-RG/hardware-shop-pos-and-inventory' -or $run.head_sha -cnotmatch '^[a-f0-9]{40}$') {throw 'The requested CI run is not a successful approved-branch candidate.'}
 $commit=[string]$run.head_sha
 $expected=[Microsoft.VisualBasic.Interaction]::InputBox('Enter the exact reviewed 40-character release commit. It must match the successful CI run.','RS Nextward | Confirm release commit')
 if ($expected -cne $commit) {throw 'Reviewed commit does not match CI.'}
 $response=Invoke-RestMethod -Uri ($base+'/artifacts?per_page=100') -Headers $headers
 function Get-ArtifactDigest([string]$name) {
  $artifacts=@($response.artifacts | Where-Object {$_.name -ceq $name -and -not $_.expired})
  if ($artifacts.Count -ne 1) {throw "Expected one active CI artifact: $name"}
  $digest=[string]$artifacts[0].digest
  if ($digest -cnotmatch '^sha256:[a-f0-9]{64}$') {throw "Verified artifact digest unavailable: $name"}
  return $digest.Substring(7)
 }
 $windowsDigest=Get-ArtifactDigest 'ars-distributor-windows-native-pilot'
 $windowsOnly=$run.head_branch -ceq 'codex/v8-update-development'
 if (-not $windowsOnly) { $mintDigest=Get-ArtifactDigest 'ars-distributor-mint-native-pilot' }
 if ([Windows.Forms.MessageBox]::Show("Sign acceptance packages from verified CI run $runId, commit $commit. This does not publish, install, activate accounting, or approve live updates.",$title,'OKCancel','Information') -ne 'OK') {return}
 $stage='Select and verify artifact ZIP'
 $windowsZip=Pick-File 'Select original Windows CI artifact ZIP' 'ZIP archive (*.zip)|*.zip'
 if (-not $windowsOnly) { $mintZip=Pick-File 'Select original Linux Mint CI artifact ZIP' 'ZIP archive (*.zip)|*.zip' }
 if ((Get-FileHash -LiteralPath $windowsZip -Algorithm SHA256).Hash -ine $windowsDigest) {throw 'Windows ZIP does not match the official CI artifact digest.'}
 if (-not $windowsOnly -and (Get-FileHash -LiteralPath $mintZip -Algorithm SHA256).Hash -ine $mintDigest) {throw 'Mint ZIP does not match the official CI artifact digest.'}
 $stage='Extract verified artifact'
 $work=Join-Path ([IO.Path]::GetTempPath()) ('ars-sign-'+[guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($work)
 Expand-Archive -LiteralPath $windowsZip -DestinationPath (Join-Path $work 'windows')
 if (-not $windowsOnly) { Expand-Archive -LiteralPath $mintZip -DestinationPath (Join-Path $work 'mint') }
 $windowsFiles=@(Get-ChildItem -LiteralPath (Join-Path $work 'windows') -Recurse -File -Filter '*.exe')
 if ($windowsOnly) {
  $stage='Verify release identity'
  $identityPath=Join-Path $work 'windows\release-commit.txt'
  if (-not (Test-Path -LiteralPath $identityPath -PathType Leaf)) {throw 'Verified CI ZIP is missing release-commit.txt.'}
  $identityText=[string](Get-Content -LiteralPath $identityPath -Raw -ErrorAction Stop)
  if ([string]::IsNullOrWhiteSpace($identityText)) {throw 'Verified CI ZIP has an empty release identity.'}
  $identity=$identityText.Trim()
  if ($identity -cne $commit) { throw 'Windows installer source differs from the reviewed release commit.' }
 }
 $mintArgs=@()
 if (-not $windowsOnly) {
  $mintFiles=@(Get-ChildItem -LiteralPath (Join-Path $work 'mint') -Recurse -File -Filter '*.deb')
  if ($mintFiles.Count -ne 1) { throw 'Unexpected Mint CI artifact contents.' }
  $mintArgs=@('--mint',$mintFiles[0].FullName)
 }
 if ($windowsFiles.Count -ne 1) { throw 'Unexpected CI artifact contents.' }
 $windows=$windowsFiles[0].FullName
 $stage='Select local signing key and tools'
 $private=Pick-File 'Select your encrypted private signing key (stays local)' 'PEM key (*.pem)|*.pem'
 $openssl=Get-Command openssl.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 if ($openssl) { $opensslPath=$openssl.Source } else { $opensslPath=Pick-File 'Select your existing OpenSSL executable' 'OpenSSL (openssl.exe)|openssl.exe' }
 $env:PATH=(Split-Path -Parent $opensslPath)+';'+$env:PATH
 $folder=New-Object Windows.Forms.FolderBrowserDialog
 try {
  $folder.Description='Choose a parent folder for signed acceptance installers'
  if ($folder.ShowDialog() -ne 'OK') { return }
  $output=Join-Path $folder.SelectedPath ('ARS-Signed-'+$commit.Substring(0,12))
 } finally { $folder.Dispose() }
 $python=Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 if (-not $python) { throw 'Python 3.11 or newer is required on the signing workstation.' }
 # OpenSSL requests the passphrase in the local console, never via arguments.
 $stage='Sign and verify installer'
 & $python.Source -3 (Join-Path $PSScriptRoot 'sign-native-installers.py') --windows $windows @mintArgs --private-key $private --public-key $public --output $output --commit $commit
 if ($LASTEXITCODE -ne 0) { throw 'Signing or verification failed. Do not distribute these files.' }
 [void][Windows.Forms.MessageBox]::Show("Signatures verified. Acceptance packages saved to: $output",$title,'OK','Information')
 Start-Process explorer.exe -ArgumentList ('"'+$output+'"')
} catch [OperationCanceledException] {
 return
} catch {
 [void][Windows.Forms.MessageBox]::Show(('Stage: '+$stage+[Environment]::NewLine+'Line: '+$_.InvocationInfo.ScriptLineNumber+[Environment]::NewLine+$_.Exception.Message),$title,'OK','Error')
 exit 1
} finally {
 if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
}
