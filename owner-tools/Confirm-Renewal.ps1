# Hold the same profile lock as Save-OwnerBusiness across receipt verification and issuance.
function Invoke-PaidRenewal($store,$issuer,$row,$prior,$receiptRef,$keyDir,$archivePath,$phrase){
 $file=Get-ProfilePath $store $issuer $row.businessId
 $guard=[IO.File]::Open(($file+'.lock'),'OpenOrCreate','ReadWrite','None')
 try {
  $fresh=Read-OwnerBusiness $store $issuer $row.businessId
  if(!$fresh.revision -or $fresh.revision -cne $prior.revision){throw 'Stale profile.'}
  $found=@($fresh.payments | Where-Object { $_.reference -ceq $receiptRef -and !$_.voidedUtc -and $_.minor -gt 0 -and $_.currency -ceq 'LKR' -and $_.serial -ceq $row.serial })
  if($found.Count -ne 1){throw 'Receipt no longer eligible.'}
  $selection=@{businessId=$row.businessId;serial=$row.serial;issuer=$issuer;until=$found[0].until}
  return Invoke-LicenseOperation @{action='renew';dir=$keyDir;folder=$archivePath;confirmed=$selection;passphrase=$phrase}
 } finally { $guard.Dispose() }
}
function Confirm-PaidRenewal($ownerWindow,$store,$issuer,$row,$prior,$payment,$keyDir,$archivePath,[switch]$Probe){
 $prompt=New-Object Windows.Forms.Form
 $prompt.Text='Confirm TEST renewal'
 $prompt.Font=$ownerWindow.Font
 $prompt.StartPosition='CenterParent'
 $prompt.ClientSize=New-Object Drawing.Size(564,354)
 $prompt.FormBorderStyle='FixedDialog'
 $prompt.MaximizeBox=$false
 $prompt.BackColor=[Drawing.Color]::White
 $info=New-Object Windows.Forms.Label
 $info.SetBounds(20,14,526,215)
 $info.Text="$($prior.name) | $($row.businessId)`r`nReceipt: $($payment.reference)    LKR $(([decimal]$payment.minor/100).ToString('N2'))`r`nCurrent expiry (UTC): $($row.expires)`r`nNew expiry: $($payment.until) at 18:30 UTC (end of Sri Lankan day).`r`n`r`nCreates a new TEST file only. No payment collection or installed access changes. Verify the receipt independently before signing.`r`n`r`nIssuer passphrase"
 $passwordBox=New-Object Windows.Forms.TextBox
 $passwordBox.SetBounds(20,230,524,28)
 $passwordBox.UseSystemPasswordChar=$true
 $cancelRenewal=New-Object Windows.Forms.Button
 $cancelRenewal.SetBounds(20,290,110,42)
 $cancelRenewal.Text='Cancel'
 $cancelRenewal.DialogResult='Cancel'
 $prompt.CancelButton=$cancelRenewal
 $signButton=New-Object Windows.Forms.Button
 $signButton.SetBounds(308,290,236,42)
 $signButton.Text='Issue TEST renewal'
 $signButton.BackColor=[Drawing.Color]::FromArgb(255,195,33)
 $signButton.FlatStyle='Flat'
 $signButton.Add_Click({
  if(!$passwordBox.Text){[void]$passwordBox.Focus();return}
  try {
   $prompt.Tag=Invoke-PaidRenewal $store $issuer $row $prior $payment.reference $keyDir $archivePath $passwordBox.Text
   $prompt.DialogResult='OK'
  } catch {
   [void][Windows.Forms.MessageBox]::Show($prompt,'Renewal not confirmed. Check the passphrase and receipt. The new date must extend coverage and be within 365 days. Reopen the register before retrying.','Review required')
   $prompt.DialogResult='Cancel'
  } finally { $passwordBox.Clear() }
 })
 $prompt.Controls.AddRange([Windows.Forms.Control[]]@($info,$passwordBox,$cancelRenewal,$signButton))
 try { if(!$Probe -and $prompt.ShowDialog($ownerWindow) -eq 'OK'){return $prompt.Tag} }
 finally { $prompt.Dispose() }
}
