# Loaded by License-Manager.ps1. No customer database or private key access.
. (Join-Path $PSScriptRoot 'Business-Profile.ps1')
function Show-LicenseRegister($archive,$snapshot,[switch]$Probe) {
 if($Probe -and ($env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted")){throw "Disposable hosted runner required."}
 $store=if($Probe){Join-Path $archive 'probe-notes'}else{Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\Owner TEST\Businesses'}
 $notes=@{}
 foreach($itemRow in $snapshot.rows){
  if(!$notes.ContainsKey($itemRow.businessId)){
   try { $notes[$itemRow.businessId]=Read-OwnerBusiness $store $snapshot.issuer $itemRow.businessId }
   catch { $notes[$itemRow.businessId]=[pscustomobject]@{name='Cannot read notes';plan='';serial='';unavailable=$true} }
  }
 }
 $panel=New-Object Windows.Forms.Form
 $panel.Text='RS Nextward ERP | TEST licenses'
 $panel.StartPosition='CenterParent'
 $panel.Font=New-Object Drawing.Font('Segoe UI',10)
 $panel.BackColor=[Drawing.Color]::White
 $panel.ForeColor=[Drawing.Color]::FromArgb(16,34,58)
 $panel.ClientSize=New-Object Drawing.Size(944,460)
 $panel.MinimumSize=New-Object Drawing.Size(958,440)
 $heading=New-Object Windows.Forms.Label
 $heading.SetBounds(18,10,904,32)
 $heading.BackColor=$panel.ForeColor
 $heading.ForeColor=[Drawing.Color]::White
 $heading.TextAlign='MiddleLeft'
 $dashboard={
  [long]$minorTotal=0
  foreach($businessNote in $notes.Values){
   foreach($line in $businessNote.payments){if($line -and !$line.voidedUtc){$minorTotal+=[long]$line.minor}}
  }
  $heading.Text="   Businesses: $($snapshot.businesses)   |   Follow-up: $($snapshot.followUp)   |   Skipped files: $($snapshot.rejected)   |   All recorded (LKR): $(([decimal]$minorTotal/100).ToString('N2'))   |   Due soon: 30 days"
 }
 & $dashboard
 $filter=New-Object Windows.Forms.TextBox
 $filter.SetBounds(160,46,290,30)
 $label=New-Object Windows.Forms.Label
 $label.SetBounds(18,48,140,28)
 $label.Text='Business or serial'
 $view=New-Object Windows.Forms.ComboBox
 $view.SetBounds(464,46,200,30)
 $view.DropDownStyle='DropDownList'
 $view.Items.AddRange([object[]]@('By business','Follow-up','All license files'))
 $view.SelectedIndex=0
 $states=New-Object Windows.Forms.ComboBox
 $states.SetBounds(678,46,170,30)
 $states.DropDownStyle='DropDownList'
 $states.Items.AddRange([object[]]@('All','Due soon','Expired','Current','Future'))
 $states.SelectedIndex=0
 $list=New-Object Windows.Forms.ListView
 $list.SetBounds(18,90,908,286)
 $list.Anchor='Top, Bottom, Left, Right'
 $list.View='Details'
 $list.FullRowSelect=$true
 $list.MultiSelect=$false
 $list.HideSelection=$false
 [void]$list.Columns.Add('Business',200)
 [void]$list.Columns.Add('Status',90)
 [void]$list.Columns.Add('Expiry (UTC)',144)
 [void]$list.Columns.Add('Follow-up',140)
 [void]$list.Columns.Add('Plan',118)
 [void]$list.Columns.Add('Business ID',350)
 [void]$list.Columns.Add('Serial',285)
 $back=New-Object Windows.Forms.Button
 $back.SetBounds(18,398,100,40)
 $back.Anchor='Bottom, Left'
 $back.Text='&Back'
 $back.DialogResult='Cancel'
 $panel.CancelButton=$back
 $copy=New-Object Windows.Forms.Button
 $copy.SetBounds(692,398,234,40)
 $copy.Anchor='Bottom, Right'
 $copy.Text='Prepare &customer copy...'
 $copy.BackColor=[Drawing.Color]::FromArgb(255,195,33)
 $copy.FlatStyle='Flat'
 $copy.Enabled=$false
 $export=New-Object Windows.Forms.Button
 $export.SetBounds(130,398,190,40)
 $export.Anchor='Bottom, Left'
 $export.Text='All &follow-ups (CSV)'
 $export.Enabled=($snapshot.followUp -gt 0 -and $snapshot.rejected -eq 0)
 $export.Add_Click({
  if([Windows.Forms.MessageBox]::Show($panel,'Save all expired and due-soon business IDs and serials in the scanned folder? Keep this CSV private.','Export owner report','YesNo','Question','Button2') -ne 'Yes'){return}
  try {
   $report=Invoke-LicenseOperation @{action='reminders';dir=$folder.Text;folder=$archive}
   $status.Text="Owner report: $($report.count) businesses. Saved to "+$report.output
   $panel.Close()
  } catch { [void][Windows.Forms.MessageBox]::Show($panel,'No report confirmed. Reopen the register and check skipped files and write access.','Export failed') }
 })
 $details=New-Object Windows.Forms.Button
 $details.SetBounds(332,398,165,40)
 $details.Anchor='Bottom, Left'
 $details.Text='Business &details...'
 $details.Enabled=$false
 $paymentsButton=New-Object Windows.Forms.Button
 $paymentsButton.SetBounds(509,398,171,40)
 $paymentsButton.Anchor='Bottom, Left'
 $paymentsButton.Text='&Payments...'
 $paymentsButton.Enabled=$false
 $panel.Controls.AddRange([Windows.Forms.Control[]]@($heading,$label,$filter,$view,$states,$list,$back,$export,$details,$paymentsButton,$copy))
 $refreshRows={
  $list.BeginUpdate()
  try {
   $copy.Enabled=$false
   $details.Enabled=$false
   $paymentsButton.Enabled=$false
   $list.Items.Clear()
   $query=$filter.Text.Trim().ToLowerInvariant()
   foreach($row in $snapshot.rows){
    if($view.SelectedIndex -eq 0 -and !$row.primary){continue}
    if($view.SelectedIndex -eq 1 -and !$row.followUp){continue}
    if($states.SelectedIndex -gt 0 -and $row.state -ne $states.Text){continue}
    $note=$notes[$row.businessId]
    if(!(($row.businessId+' '+$row.serial+' '+$note.name+' '+$note.plan).ToLowerInvariant().Contains($query))){continue}
    $displayName=if($note.name){$note.name}else{$row.businessId}
    $entry=$list.Items.Add([string]$displayName)
    [void]$entry.SubItems.Add($row.state)
    [void]$entry.SubItems.Add($row.expires.Substring(0,16).Replace('T',' '))
    $stageText=if(!$row.primary -or $note.unavailable){'-'}elseif($note.serial -ceq $row.serial){$note.stage}else{'New'}
    [void]$entry.SubItems.Add($stageText)
    [void]$entry.SubItems.Add([string]$note.plan)
    [void]$entry.SubItems.Add($row.businessId)
    [void]$entry.SubItems.Add($row.serial)
    $entry.Tag=$row
   }
  } finally { $list.EndUpdate() }
 }
 $view.Add_SelectedIndexChanged($refreshRows)
 $filter.Add_TextChanged($refreshRows)
 $states.Add_SelectedIndexChanged($refreshRows)
 $list.Add_SelectedIndexChanged({
  $details.Enabled=($list.SelectedItems.Count -eq 1 -and $list.SelectedItems[0].Tag.primary -and !$notes[$list.SelectedItems[0].Tag.businessId].unavailable)
  $paymentsButton.Enabled=$details.Enabled
  $copy.Enabled=($list.SelectedItems.Count -eq 1 -and $list.SelectedItems[0].Tag.primary -and $list.SelectedItems[0].Tag.state -in @('Current','Due soon'))
 })
 $paymentsButton.Add_Click({
  $chosen=$list.SelectedItems[0].Tag
  $priorNote=$notes[$chosen.businessId]
  if(!$priorNote.name){[void][Windows.Forms.MessageBox]::Show($panel,'Save the business name in Business details first.');return}
  $notes[$chosen.businessId]=Show-RenewalHistory $panel $store $snapshot.issuer $chosen $priorNote $folder.Text $archive
  & $dashboard
  if($panel.Tag){
   $status.Text='Renewal created. Reopen the register to prepare a verified customer copy: '+$panel.Tag.output
   $panel.Close()
  }
 })
 $details.Add_Click({
  $chosen=$list.SelectedItems[0].Tag
  $updated=Edit-OwnerBusiness $panel $store $snapshot.issuer $chosen $notes[$chosen.businessId]
  if($updated){$notes[$chosen.businessId]=$updated; & $refreshRows}
 })
 $copy.Add_Click({
  $selected=$list.SelectedItems[0].Tag
  $original=New-Object Windows.Forms.OpenFileDialog
  $target=New-Object Windows.Forms.FolderBrowserDialog
  try {
   $original.Title='Select the original request for '+$selected.businessId
   $original.Filter='Customer request (*.json)|*.json'
   if($original.ShowDialog($panel) -ne 'OK'){return}
   $target.Description='Choose a destination outside issuer storage. A new delivery folder will be created.'
   if($target.ShowDialog($panel) -ne 'OK'){return}
   $delivery=Invoke-LicenseOperation @{action='copy';dir=$folder.Text;folder=$archive;path=$original.FileName;serial=$selected.serial;destination=$target.SelectedPath}
   $status.Text='Verified customer copy: '+$delivery.output
   $panel.Close()
  } catch {
   [void][Windows.Forms.MessageBox]::Show($panel,'Check the original request, validity and destination. Existing copies are never replaced.','Copy not confirmed')
  } finally { $original.Dispose(); $target.Dispose() }
 })
 try {
  & $refreshRows
  if($Probe){
   if($list.Items.Count -ne $snapshot.businesses){throw 'Business grouping failed.'}
   $view.SelectedIndex=1
   if($list.Items.Count -ne $snapshot.followUp){throw 'Follow-up filter failed.'}
   $view.SelectedIndex=2
   if($list.Items.Count -ne @($snapshot.rows).Count){throw 'Register rendering mismatch.'}
   $sample=$snapshot.rows[0]
   $initial=$notes[$sample.businessId]
   Edit-OwnerBusiness $panel $store $snapshot.issuer $sample $initial -Probe
   $first=Save-OwnerBusiness $store $snapshot.issuer $sample $initial 'Demo Traders' 'Pilot' 'Contacted'
   $second=Save-OwnerBusiness $store $snapshot.issuer $sample $first 'Demo Traders' 'Pilot' 'Awaiting reply'
   $staleRejected=$false
   try { [void](Save-OwnerBusiness $store $snapshot.issuer $sample $first 'Stale' '' 'New') } catch { $staleRejected=$true }
   if(!$staleRejected){throw 'Stale edit accepted.'}
   $notes[$sample.businessId]=Read-OwnerBusiness $store $snapshot.issuer $sample.businessId
   $change=@{kind='record';reference='RSN-TEST-101';amount=[decimal]1200.05;received='2025-01-01';until='2025-12-31'}
   $paid=Save-OwnerBusiness $store $snapshot.issuer $sample $second 'Demo Traders' 'Pilot' 'Awaiting reply' $change
   $duplicateRejected=$false
   try { [void](Save-OwnerBusiness $store $snapshot.issuer $sample $paid 'Demo Traders' 'Pilot' 'Awaiting reply' $change) } catch { $duplicateRejected=($_.Exception.Message -eq 'Duplicate receipt.') }
   if(!$duplicateRejected){throw 'Receipt uniqueness failed.'}
   $edited=Save-OwnerBusiness $store $snapshot.issuer $sample $paid 'Demo Traders' 'Pilot' 'Awaiting reply'
   if($edited.payments.Count -ne 1 -or $edited.payments[0].minor -ne 120005){throw 'Payment lost after edit.'}
   [void](Save-OwnerBusiness $store $snapshot.issuer $sample $edited 'Demo Traders' 'Pilot' 'Awaiting reply' @{kind='void';reference='RSN-TEST-101'})
   $persisted=Read-OwnerBusiness $store $snapshot.issuer $sample.businessId
   if(!$persisted.payments[0].voidedUtc){throw 'Correction lost.'}
   Show-RenewalHistory $panel $store $snapshot.issuer $sample $persisted -Probe
   $filter.Text='demo traders'
   if($list.Items.Count -ne 1 -or $list.Items[0].SubItems[3].Text -ne 'Awaiting reply'){throw 'Business details did not persist.'}
   $filter.Text='not-a-business'
   if($list.Items.Count){throw 'Search filter failed.'}
  } else { [void]$panel.ShowDialog($form) }
 } finally { $panel.Dispose() }
}
