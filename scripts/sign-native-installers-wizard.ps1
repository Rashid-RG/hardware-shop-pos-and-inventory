# Owner-only graphical signing wizard. No publication or installation.
Add-Type -AssemblyName System.Windows.Forms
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
try {
 $commit='2e5ef7098115282422b0b38697a6c6bcf436cf33'
 $public=Join-Path (Split-Path -Parent $PSScriptRoot) 'release-trust\release-signing-public.pem'
 if ([Windows.Forms.MessageBox]::Show("Sign the Windows and Mint installers from successful CI build #3075 only. This does not publish or install anything.",$title,'OKCancel','Information') -ne 'OK') { return }
 $windowsZip=Pick-File 'Select original Windows CI artifact ZIP' 'ZIP archive (*.zip)|*.zip'
 $mintZip=Pick-File 'Select original Linux Mint CI artifact ZIP' 'ZIP archive (*.zip)|*.zip'
 if ((Get-FileHash -LiteralPath $windowsZip -Algorithm SHA256).Hash -ine 'd31d6e6ad65df12e5e7e6f292e31aeb2d04a607a4a1eb2cfefd9001041df1802') { throw 'Windows artifact does not match approved CI build #3075.' }
 if ((Get-FileHash -LiteralPath $mintZip -Algorithm SHA256).Hash -ine '674855450adf83cb1405fe3878b9d0f200ac591d02e3cf1458780de383cc5a67') { throw 'Mint artifact does not match approved CI build #3075.' }
 $work=Join-Path ([IO.Path]::GetTempPath()) ('ars-sign-'+[guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($work)
 Expand-Archive -LiteralPath $windowsZip -DestinationPath (Join-Path $work 'windows')
 Expand-Archive -LiteralPath $mintZip -DestinationPath (Join-Path $work 'mint')
 $windowsFiles=@(Get-ChildItem -LiteralPath (Join-Path $work 'windows') -Recurse -File -Filter '*.exe')
 $mintFiles=@(Get-ChildItem -LiteralPath (Join-Path $work 'mint') -Recurse -File -Filter '*.deb')
 if ($windowsFiles.Count -ne 1 -or $mintFiles.Count -ne 1) { throw 'Unexpected CI artifact contents.' }
 $windows=$windowsFiles[0].FullName
 $mint=$mintFiles[0].FullName
 $private=Pick-File 'Select your encrypted private signing key (stays local)' 'PEM key (*.pem)|*.pem'
 $openssl=Get-Command openssl.exe -ErrorAction SilentlyContinue
 if ($openssl) { $opensslPath=$openssl.Source } else { $opensslPath=Pick-File 'Select your existing OpenSSL executable' 'OpenSSL (openssl.exe)|openssl.exe' }
 $env:PATH=(Split-Path -Parent $opensslPath)+';'+$env:PATH
 $folder=New-Object Windows.Forms.FolderBrowserDialog
 try {
  $folder.Description='Choose a parent folder for signed acceptance installers'
  if ($folder.ShowDialog() -ne 'OK') { return }
  $output=Join-Path $folder.SelectedPath ('ARS-Signed-'+$commit.Substring(0,12))
 } finally { $folder.Dispose() }
 $python=Get-Command py.exe -ErrorAction SilentlyContinue
 if (-not $python) { throw 'Python 3.11 or newer is required on the signing workstation.' }
 # OpenSSL requests the passphrase in the local console, never via arguments.
 & $python.Source -3 (Join-Path $PSScriptRoot 'sign-native-installers.py') --windows $windows --mint $mint --private-key $private --public-key $public --output $output --commit $commit
 if ($LASTEXITCODE -ne 0) { throw 'Signing or verification failed. Do not distribute these files.' }
 [void][Windows.Forms.MessageBox]::Show("Signatures verified. Acceptance packages saved to: $output",$title,'OK','Information')
 Start-Process explorer.exe -ArgumentList ('"'+$output+'"')
} catch [OperationCanceledException] {
 return
} catch {
 [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,$title,'OK','Error')
 exit 1
} finally {
 if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
}
