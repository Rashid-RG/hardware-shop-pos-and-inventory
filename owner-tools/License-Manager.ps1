# Owner workstation only. Requires Windows PowerShell 5.1 and Node.
param([switch]$CheckUI)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$bridge=Join-Path $PSScriptRoot 'license-bridge.mjs'
$nodeExe=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
function Invoke-LicenseOperation($payload) {
 $proc=New-Object Diagnostics.Process
 $start=$proc.StartInfo
 $start.FileName=$nodeExe
 $start.Arguments='"'+$bridge+'"'
 $start.UseShellExecute=$false
 $start.CreateNoWindow=$true
 $start.RedirectStandardInput=$true
 $start.RedirectStandardOutput=$true
 $start.StandardOutputEncoding=[Text.Encoding]::UTF8
 try {
  [void]$proc.Start()
  $bytes=[Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress -Depth 5))
  try { $proc.StandardInput.BaseStream.Write($bytes,0,$bytes.Length) }
  finally { [Array]::Clear($bytes,0,$bytes.Length); $proc.StandardInput.BaseStream.Close() }
  $answer=$proc.StandardOutput.ReadToEnd() | ConvertFrom-Json
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0 -or !$answer -or $answer.error) { throw ("Operation failed: "+$payload.action+" / "+$answer.stage) }
  return $answer
 } finally { $proc.Dispose() }
}
. (Join-Path $PSScriptRoot 'License-Register.ps1')
$form=New-Object Windows.Forms.Form
$form.Text='RS Nextward ERP | Owner tools'
$form.StartPosition='CenterScreen'
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.Font=New-Object Drawing.Font('Segoe UI',10)
$form.AutoScaleMode='Font'
$form.ClientSize=New-Object Drawing.Size(636,456)
$form.BackColor=[Drawing.Color]::White
$form.ForeColor=[Drawing.Color]::FromArgb(16,34,58)
function New-Field($kind,$caption,$x,$y,$w,$h) {
 $control=New-Object ("Windows.Forms."+$kind)
 $control.SetBounds($x,$y,$w,$h)
 $control.Text=$caption
 if ($kind -eq 'Label') { $control.TextAlign='MiddleLeft' }
 $form.Controls.Add($control)
 return $control
}
$title=New-Field Label '     RS Nextward ERP    /    TEST license manager' 0 0 636 58
$title.BackColor=$form.ForeColor
$title.ForeColor=[Drawing.Color]::White
$title.Font=New-Object Drawing.Font('Segoe UI',14,[Drawing.FontStyle]::Bold)
[void](New-Field Label 'Encrypted issuer folder' 24 70 400 24)
$folder=New-Field TextBox '' 24 98 460 28
$folder.ReadOnly=$true
$browse=New-Field Button '&Browse...' 494 94 118 34
[void](New-Field Label 'Customer request (.json)' 24 134 400 24)
$request=New-Field TextBox '' 24 162 460 28
$request.ReadOnly=$true
$choose=New-Field Button '&Open...' 494 158 118 34
[void](New-Field Label 'Days (1-365)' 24 200 140 24)
$days=New-Field NumericUpDown '' 24 228 125 30
$days.Minimum=1
$days.Maximum=365
$days.Value=30
[void](New-Field Label 'Issuer passphrase' 172 200 420 24)
$secret=New-Field TextBox '' 172 228 440 28
$secret.UseSystemPasswordChar=$true
$secret.MaxLength=512
$status=New-Field TextBox 'Verify the customer independently. Only send the issued JSON file.' 24 278 588 88
$status.Multiline=$true
$status.ReadOnly=$true
$status.ScrollBars='Vertical'
$status.Height=88
$close=New-Field Button '&Close' 24 386 114 44
$close.DialogResult='Cancel'
$form.CancelButton=$close
$verify=New-Field Button '&Verify license...' 150 386 210 44
$verify.Add_Click({
 $secret.Clear()
 if (!$folder.Text -or !$request.Text) { $status.Text='Choose the issuer folder and the original customer request first. No passphrase needed.'; return }
 $picker=New-Object Windows.Forms.OpenFileDialog
 $picker.Filter='Issued TEST license (*.json)|*.json'
 try {
  if ($picker.ShowDialog($form) -ne 'OK') { return }
  $status.Text='Checking license...'
  $verified=Invoke-LicenseOperation @{action='check';dir=$folder.Text;path=$request.Text;file=$picker.FileName}
  $status.Text="Valid for $($verified.businessId)`r`nSerial: $($verified.serial)`r`nExpires (UTC): $($verified.expiresUtc)"
 } catch { $status.Text='Could not verify a current TEST license. Check the issuer, original request, license file and expiry.' }
 finally { $picker.Dispose() }
})
$issue=New-Field Button '&Review and issue...' 386 386 226 44
$issue.BackColor=[Drawing.Color]::FromArgb(255,195,33)
$issue.FlatStyle='Flat'
$inventory=New-Field Button 'License &register...' 432 12 180 34
$inventory.BackColor=[Drawing.Color]::White
$inventory.BringToFront()
$inventory.Add_Click({
 $secret.Clear()
 if (!$folder.Text) { $status.Text='Choose the issuer folder first. No passphrase needed.'; return }
 $picker=New-Object Windows.Forms.FolderBrowserDialog
 $picker.ShowNewFolderButton=$false
 $picker.Description='Choose a folder of issued RSN-TEST files. Subfolders are not scanned.'
 try {
  if($picker.ShowDialog($form) -ne 'OK'){return}
  $snapshot=Invoke-LicenseOperation @{action='register';dir=$folder.Text;folder=$picker.SelectedPath}
  Show-LicenseRegister $picker.SelectedPath $snapshot
 } catch { $status.Text='Cannot open register. Check the public key and choose a folder with at most 1,000 TEST files.' }
 finally { $picker.Dispose() }
})
$browse.Add_Click({
 $picker=New-Object Windows.Forms.FolderBrowserDialog
 $picker.ShowNewFolderButton=$false
 try { if ($picker.ShowDialog($form) -eq 'OK') { $folder.Text=$picker.SelectedPath; $secret.Clear(); $status.Clear() } }
 finally { $picker.Dispose() }
})
$choose.Add_Click({
 $picker=New-Object Windows.Forms.OpenFileDialog
 $picker.Filter='License request (*.json)|*.json'
 try { if ($picker.ShowDialog($form) -eq 'OK') { $request.Text=$picker.FileName; $secret.Clear(); $status.Clear() } }
 finally { $picker.Dispose() }
})
$issue.Add_Click({
 try {
  if (!$folder.Text -or !$request.Text -or !$secret.Text) { $status.Text='Choose the issuer folder and request, then enter the passphrase.'; return }
  $payload=@{action='review';dir=$folder.Text;path=$request.Text}
  $checked=Invoke-LicenseOperation $payload
  if (!$checked.businessId -or !$checked.issuerFingerprint) { throw 'Invalid request.' }
  $msg="Business: $($checked.businessId)`nIssuer: $($checked.issuerFingerprint)`n`nHave you verified this customer and approved $($days.Value) days of TEST access?"
  if ([Windows.Forms.MessageBox]::Show($form,$msg,'Confirm TEST license','YesNo','Question','Button2') -ne 'Yes') { $status.Text='Cancelled. No license issued.'; return }
  $payload.action='issue'
  $payload.confirmed=$checked
  $payload.days=[int]$days.Value
  $payload.passphrase=$secret.Text
  $result=Invoke-LicenseOperation $payload
  $status.Text='Send only this TEST license: '+$result.output
 } catch { $status.Text='Could not confirm issuance. Check the output folder, issuer, request and passphrase before retrying.' }
 finally { $secret.Clear(); $payload=$null }
})
try { if (!$CheckUI) { [void]$form.ShowDialog() } }
finally { $form.Dispose() }
