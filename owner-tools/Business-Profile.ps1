# Private TEST records. Never consulted for license validity.
. (Join-Path $PSScriptRoot 'Renewal-History.ps1')
Add-Type -AssemblyName System.Security
function Get-ProfilePath($store,$issuer,$business){
 if($issuer -cnotmatch '^[0-9a-f]{64}$' -or $business -cnotmatch '^rsn_biz_[0-9a-f]{32}$'){throw 'Invalid identity.'}
 return Join-Path (Join-Path $store $issuer) ($business+'.dpapi')
}
function Read-OwnerBusiness($store,$issuer,$business){
 $file=Get-ProfilePath $store $issuer $business
 if(!(Test-Path -LiteralPath $file)){
  return [pscustomobject]@{name='';plan='';stage='New';serial='';revision=''}
 }
 $item=Get-Item -LiteralPath $file -Force
 if($item.Length -gt 1048576 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid profile file.'}
 $entropy=[Text.Encoding]::UTF8.GetBytes($issuer+':'+$business)
 $plain=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$entropy,'CurrentUser')
 try {
  $record=[Text.Encoding]::UTF8.GetString($plain) | ConvertFrom-Json
  if($record.schema -ne 1 -or $record.revision -cnotmatch '^[a-f0-9]{32}$'){throw 'Invalid profile.'}
  return $record
 } finally { [Array]::Clear($plain,0,$plain.Length) }
}
function Save-OwnerBusiness($store,$issuer,$row,$previous,[string]$company,[string]$planLabel,[string]$stage,$paymentChange=$null){
 $company=$company.Trim()
 $planLabel=$planLabel.Trim()
 if(!$company -or $company.Length -gt 90 -or $planLabel.Length -gt 45 -or ($company+$planLabel) -match '[\p{Cc}\p{Cf}]'){throw 'Invalid business details.'}
 if(!$row.primary -or $row.serial -cnotmatch '^[0-9a-f]{32}$' -or $stage -cnotin @('New','Contacted','Awaiting reply','Review requested','Declined')){throw 'Invalid follow-up.'}
 $file=Get-ProfilePath $store $issuer $row.businessId
 [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
 $lock=[IO.File]::Open(($file+'.lock'),'OpenOrCreate','ReadWrite','None')
 try {
  $current=Read-OwnerBusiness $store $issuer $row.businessId
  if($current.revision -cne $previous.revision){throw 'Profile changed. Reopen register.'}
  $version=[guid]::NewGuid().ToString('N')
  $payments=@($current.payments | Where-Object { $null -ne $_ })
  if($paymentChange){ $payments=@(Update-RenewalEntries $payments $paymentChange $row) }
  $record=[pscustomobject]@{schema=1;payments=$payments;revision=$version;name=$company;plan=$planLabel;serial=$row.serial;stage=$stage}
  $entropy=[Text.Encoding]::UTF8.GetBytes($issuer+':'+$row.businessId)
  $plain=[Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Compress -Depth 5))
  try { $cipher=[Security.Cryptography.ProtectedData]::Protect($plain,$entropy,'CurrentUser') }
  finally { [Array]::Clear($plain,0,$plain.Length) }
  if($cipher.Length -gt 1048576){throw 'Profile capacity reached.'}
  $temp=$file+'.'+$version+'.tmp'
  try {
   $stream=[IO.File]::Open($temp,'CreateNew','Write','None')
   try { $stream.Write($cipher,0,$cipher.Length); $stream.Flush($true) } finally { $stream.Dispose() }
   if($current.revision){[IO.File]::Replace($temp,$file,($file+'.previous'))}
   else{[IO.File]::Move($temp,$file)}
  } finally { if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)} }
  return $record
 } finally { $lock.Dispose() }
}
function Edit-OwnerBusiness($parentWindow,$store,$issuer,$row,$previous,[switch]$Probe){
 $dialog=New-Object Windows.Forms.Form
 $dialog.Text='Business details | TEST'
 $dialog.StartPosition='CenterParent'
 $dialog.Font=$parentWindow.Font
 $dialog.BackColor=[Drawing.Color]::White
 $dialog.FormBorderStyle='FixedDialog'
 $dialog.MaximizeBox=$false
 $dialog.ClientSize=New-Object Drawing.Size(520,360)
 function Add-EditorField($kind,$caption,$top,$width=470){
  $widget=New-Object ('Windows.Forms.'+$kind)
  $widget.SetBounds(24,$top,$width,28)
  $widget.Text=$caption
  $dialog.Controls.Add($widget)
  return $widget
 }
 [void](Add-EditorField Label $row.businessId 16)
 [void](Add-EditorField Label 'Business name (required)' 52)
 $companyField=Add-EditorField TextBox $previous.name 76
 $companyField.MaxLength=90
 [void](Add-EditorField Label 'Plan label (optional)' 115)
 $planField=Add-EditorField TextBox $previous.plan 140
 $planField.MaxLength=45
 [void](Add-EditorField Label 'Renewal follow-up for this license' 180)
 $stageField=Add-EditorField ComboBox '' 205
 $stageField.DropDownStyle='DropDownList'
 $stageField.Items.AddRange([object[]]@('New','Contacted','Awaiting reply','Review requested','Declined'))
 $stageField.SelectedIndex=0
 if($previous.serial -ceq $row.serial){$stageField.SelectedItem=$previous.stage}
 [void](Add-EditorField Label 'Private to this Windows user. Does not change license validity.' 250)
 $cancel=Add-EditorField Button '&Cancel' 295 115
 $cancel.Height=40
 $cancel.DialogResult='Cancel'
 $dialog.CancelButton=$cancel
 $commit=Add-EditorField Button '&Save details' 295 170
 $commit.SetBounds(324,295,170,40)
 $commit.BackColor=[Drawing.Color]::FromArgb(255,195,33)
 $commit.FlatStyle='Flat'
 $commit.Add_Click({
  if(!$companyField.Text.Trim()){[void]$companyField.Focus();return}
  try {
   $dialog.Tag=Save-OwnerBusiness $store $issuer $row $previous $companyField.Text $planField.Text $stageField.Text
   $dialog.DialogResult='OK'
  } catch { [void][Windows.Forms.MessageBox]::Show($dialog,'Save not confirmed. Check details and reopen the register before retrying.','Business details') }
 })
 try {
  if($Probe){if($stageField.Text -ne 'New'){throw 'Stale stage.'};return}
  if($dialog.ShowDialog($parentWindow) -eq 'OK'){return $dialog.Tag}
 } finally { $dialog.Dispose() }
}
