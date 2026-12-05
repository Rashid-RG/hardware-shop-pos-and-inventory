# Read-only support wizard. No dependency installation, PATH changes or restart.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
. (Join-Path $PSScriptRoot 'windows-legacy-compatibility.ps1')
$title='RS Nextward | Legacy Update Compatibility'
$dialog=New-Object Windows.Forms.FolderBrowserDialog
$dialog.Description='Select the installed ARS Distributors 1.0.2 application folder.'
$dialog.ShowNewFolderButton=$false
try {
 if ($dialog.ShowDialog() -ne 'OK') {return}
 $result=Get-ArsLegacyCompatibility $dialog.SelectedPath
 $lines=@(('Verified installed version: '+$result.version),'Supported Node.js and matching npm located.',('OpenSSL PATH matches: '+$result.opensslPathCount),'')
 if ($result.opensslCandidates.Count) {
  $lines+='Local OpenSSL candidates (not approved for execution):'
  foreach ($item in $result.opensslCandidates) {$lines+=@($item.path,('SHA-256: '+$item.sha256),('Signature: '+$item.authenticodeStatus),'')}
 } else {$lines+='No OpenSSL candidate located in the standard installation directories.'}
 $lines+='Contact RS Nextward for independent dependency verification. No application, database or PATH settings were changed. Live activation remains locked.'
 [void][Windows.Forms.MessageBox]::Show(($lines -join [Environment]::NewLine),$title,'OK','Information')
} catch {
 [void][Windows.Forms.MessageBox]::Show('Legacy compatibility could not be verified. Existing files and database were not changed. Contact RS Nextward.',$title,'OK','Warning')
 exit 1
} finally {$dialog.Dispose()}
