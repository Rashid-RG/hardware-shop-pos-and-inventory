# TEST records only. This does not process payments or authorize access.
. (Join-Path $PSScriptRoot 'Confirm-Renewal.ps1')
function Update-RenewalEntries($entries,$change,$row) {
 $items=@($entries | Where-Object { $null -ne $_ })
 $reference=([string]$change.reference).Trim().ToUpperInvariant()
 if($reference -cnotmatch '^[A-Z0-9][A-Z0-9./_-]{0,39}$'){throw 'Invalid receipt reference.'}
 $match=@($items | Where-Object { $_.reference -eq $reference })
 $stamp=[datetime]::UtcNow.ToString('o')
 if($change.kind -eq 'void'){
  if($match.Count -ne 1 -or $match[0].voidedUtc){throw 'Receipt unavailable.'}
  $match[0].voidedUtc=$stamp
 } elseif($change.kind -eq 'record'){
  if($match.Count){throw 'Duplicate receipt.'}
  if($items.Count -ge 1000){throw 'History limit.'}
  $amount=[decimal]$change.amount
  if($amount -le 0 -or $amount -gt 999999999.99 -or [decimal]::Round($amount,2) -ne $amount){throw 'Invalid amount.'}
  $culture=[Globalization.CultureInfo]::InvariantCulture
  $received=[datetime]::ParseExact($change.received,'yyyy-MM-dd',$culture)
  $until=[datetime]::ParseExact($change.until,'yyyy-MM-dd',$culture)
  if($received -gt [datetime]::Today -or $until -lt $received){throw 'Invalid dates.'}
  $items+=[pscustomobject]@{reference=$reference;currency='LKR';minor=[long]($amount*100);received=$change.received;until=$change.until;serial=$row.serial;recordedUtc=$stamp;voidedUtc=''}
 } else {throw 'Unknown action.'}
 return $items
}
function Show-RenewalHistory($parentWindow,$store,$issuer,$row,$previous,$keyDir,$archivePath,[switch]$Probe){
 $win=New-Object Windows.Forms.Form
 $win.Text='Renewal payments | TEST'
 $win.StartPosition='CenterParent'
 $win.Font=$parentWindow.Font
 $win.BackColor=[Drawing.Color]::White
 $win.FormBorderStyle='FixedDialog'
 $win.MaximizeBox=$false
 $win.ClientSize=New-Object Drawing.Size(790,485)
 $win.Tag=$previous
 function Add-PaymentControl($kind,$caption,$x,$y,$w,$h=27){
  $control=New-Object ('Windows.Forms.'+$kind)
  $control.SetBounds($x,$y,$w,$h)
  if($caption){$control.Text=$caption}
  $win.Controls.Add($control)
  return $control
 }
 [void](Add-PaymentControl Label ($previous.name+'  |  '+$row.businessId) 18 14 754)
 [void](Add-PaymentControl Label 'Record payments received elsewhere. This does not collect money or extend a license.' 18 43 754)
 $history=Add-PaymentControl ListView '' 18 74 754 190
 $history.View='Details'
 $history.FullRowSelect=$true
 $history.MultiSelect=$false
 $history.HideSelection=$false
 [void]$history.Columns.Add('Received',110)
 [void]$history.Columns.Add('Receipt',214)
 [void]$history.Columns.Add('LKR',145,[Windows.Forms.HorizontalAlignment]::Right)
 [void]$history.Columns.Add('Paid through',130)
 [void]$history.Columns.Add('Status',109)
 $summary=Add-PaymentControl Label '' 18 278 754
 [void](Add-PaymentControl Label 'Receipt reference' 18 316 202)
 [void](Add-PaymentControl Label 'Amount (LKR)' 236 316 158)
 [void](Add-PaymentControl Label 'Received' 405 316 166)
 [void](Add-PaymentControl Label 'Paid through' 588 316 182)
 $receipt=Add-PaymentControl TextBox '' 18 342 202
 $receipt.MaxLength=40
 $sumField=Add-PaymentControl NumericUpDown '' 236 342 154
 $sumField.DecimalPlaces=2
 $sumField.Maximum=[decimal]999999999.99
 $receivedField=Add-PaymentControl DateTimePicker '' 405 342 165
 $receivedField.MaxDate=[datetime]::Today
 $untilField=Add-PaymentControl DateTimePicker '' 588 342 182
 foreach($dateField in @($receivedField,$untilField)){ $dateField.Format='Custom'; $dateField.CustomFormat='yyyy-MM-dd' }
 $backButton=Add-PaymentControl Button '&Back' 18 415 116 42
 $backButton.DialogResult='Cancel'
 $win.CancelButton=$backButton
 $voidButton=Add-PaymentControl Button '&Void selected record' 150 415 205 42
 $renewButton=Add-PaymentControl Button '&Renew TEST...' 366 415 182 42
 $renewButton.Enabled=$false
 $recordButton=Add-PaymentControl Button '&Record payment' 564 415 206 42
 $recordButton.BackColor=[Drawing.Color]::FromArgb(255,195,33)
 $recordButton.FlatStyle='Flat'
 $refreshPayments={
  $history.Items.Clear()
  $voidButton.Enabled=$false
  $renewButton.Enabled=$false
  [long]$totalMinor=0
  $lastDate=''
  foreach($payment in ($win.Tag.payments | Sort-Object recordedUtc -Descending)){
   if(!$payment){continue}
   $item=$history.Items.Add([string]$payment.received)
   [void]$item.SubItems.Add($payment.reference)
   [void]$item.SubItems.Add(([decimal]$payment.minor/100).ToString('N2'))
   [void]$item.SubItems.Add($payment.until)
   $item.Tag=$payment
   if($payment.voidedUtc){[void]$item.SubItems.Add('Voided')}
   else{
    [void]$item.SubItems.Add('Recorded')
    $totalMinor+=[long]$payment.minor
    if($payment.until -gt $lastDate){$lastDate=$payment.until}
   }
  }
  if(!$lastDate){$lastDate='None'}
  $summary.Text='Recorded total: LKR '+([decimal]$totalMinor/100).ToString('N2')+'     |     Latest paid-through date: '+$lastDate
 }
 $history.Add_SelectedIndexChanged({$voidButton.Enabled=($history.SelectedItems.Count -eq 1 -and !$history.SelectedItems[0].Tag.voidedUtc)
  $renewButton.Enabled=($voidButton.Enabled -and $history.SelectedItems[0].Tag.serial -ceq $row.serial)
 })
 $renewButton.Add_Click({
  $result=Confirm-PaidRenewal $win $store $issuer $row $win.Tag $history.SelectedItems[0].Tag $keyDir $archivePath
  if($result){
   $parentWindow.Tag=$result
   $win.Close()
  }
 })
 $persist={
  param($change)
  $prior=$win.Tag
  $stageValue=if($prior.serial -eq $row.serial){$prior.stage}else{'New'}
  try {
   $win.Tag=Save-OwnerBusiness $store $issuer $row $prior $prior.name $prior.plan $stageValue $change
   $receipt.Clear()
   $sumField.Value=0
   & $refreshPayments
  } catch {
   [void][Windows.Forms.MessageBox]::Show($win,'Save not confirmed. Check the receipt, amount and dates. Reopen the register to check history before retrying.','Renewal history')
  }
 }
 $recordButton.Add_Click({
  $refText=$receipt.Text.Trim().ToUpperInvariant()
  if($refText -cnotmatch '^[A-Z0-9][A-Z0-9./_-]{0,39}$' -or $sumField.Value -le 0 -or $untilField.Value.Date -lt $receivedField.Value.Date){
   [void][Windows.Forms.MessageBox]::Show($win,'Use a receipt ID starting with a letter or digit (A-Z, 0-9, . / _ -), a positive amount and an end date on or after receipt.');return
  }
  if(@($win.Tag.payments | Where-Object {$_.reference -eq $refText}).Count){[void][Windows.Forms.MessageBox]::Show($win,'This receipt reference is already recorded.');return}
  $culture=[Globalization.CultureInfo]::InvariantCulture
  $change=@{kind='record';reference=$refText;amount=$sumField.Value;received=$receivedField.Value.ToString('yyyy-MM-dd',$culture);until=$untilField.Value.ToString('yyyy-MM-dd',$culture)}
  if([Windows.Forms.MessageBox]::Show($win,"Record LKR $($change.amount) for $($previous.name), receipt $refText, through $($change.until)?",'Confirm receipt','YesNo','Question','Button2') -eq 'Yes'){& $persist $change}
 })
 $voidButton.Add_Click({
  $selectedPayment=$history.SelectedItems[0].Tag
  if([Windows.Forms.MessageBox]::Show($win,"Mark $($selectedPayment.reference) as void? This keeps the history and does not refund money or revoke issued licenses.",'Confirm correction','YesNo','Question','Button2') -eq 'Yes'){
   & $persist @{kind='void';reference=$selectedPayment.reference}
  }
 })
 try {
  & $refreshPayments
  if($Probe){Confirm-PaidRenewal $win $store $issuer $row $previous $previous.payments[0] $keyDir $archivePath -Probe; if($history.Items.Count -ne 1 -or $history.Items[0].SubItems[4].Text -ne 'Voided'){throw 'History display mismatch.'};return}
  [void]$win.ShowDialog($parentWindow)
  return $win.Tag
 } finally { $win.Dispose() }
}
