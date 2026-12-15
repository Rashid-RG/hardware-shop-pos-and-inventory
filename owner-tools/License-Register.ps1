# Loaded by License-Manager.ps1. No customer database or private key access.
function Show-LicenseRegister($archive,$snapshot,[switch]$Probe) {
 $panel=New-Object Windows.Forms.Form
 $panel.Text='RS Nextward ERP | TEST licenses'
 $panel.StartPosition='CenterParent'
 $panel.Font=New-Object Drawing.Font('Segoe UI',10)
 $panel.BackColor=[Drawing.Color]::White
 $panel.ForeColor=[Drawing.Color]::FromArgb(16,34,58)
 $panel.ClientSize=New-Object Drawing.Size(944,460)
 $panel.MinimumSize=New-Object Drawing.Size(900,440)
 $heading=New-Object Windows.Forms.Label
 $heading.SetBounds(18,10,904,32)
 $heading.Text="Businesses: $($snapshot.businesses)   |   Follow-up: $($snapshot.followUp)   |   Skipped files: $($snapshot.rejected)   |   Due soon: within 30 days (UTC)."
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
 [void]$list.Columns.Add('Status',100)
 [void]$list.Columns.Add('Expiry (UTC)',144)
 [void]$list.Columns.Add('Business ID',350)
 [void]$list.Columns.Add('Serial',285)
 $back=New-Object Windows.Forms.Button
 $back.SetBounds(18,398,100,40)
 $back.Anchor='Bottom, Left'
 $back.Text='&Back'
 $back.DialogResult='Cancel'
 $panel.CancelButton=$back
 $copy=New-Object Windows.Forms.Button
 $copy.SetBounds(650,398,276,40)
 $copy.Anchor='Bottom, Right'
 $copy.Text='Prepare &customer copy...'
 $copy.BackColor=[Drawing.Color]::FromArgb(255,195,33)
 $copy.FlatStyle='Flat'
 $copy.Enabled=$false
 $export=New-Object Windows.Forms.Button
 $export.SetBounds(132,398,255,40)
 $export.Anchor='Bottom, Left'
 $export.Text='Export all &follow-ups (CSV)'
 $export.Enabled=($snapshot.followUp -gt 0 -and $snapshot.rejected -eq 0)
 $export.Add_Click({
  if([Windows.Forms.MessageBox]::Show($panel,'Save all expired and due-soon business IDs and serials in the scanned folder? Keep this CSV private.','Export owner report','YesNo','Question','Button2') -ne 'Yes'){return}
  try {
   $report=Invoke-LicenseOperation @{action='reminders';dir=$folder.Text;folder=$archive}
   $status.Text="Owner report: $($report.count) businesses. Saved to "+$report.output
   $panel.Close()
  } catch { [void][Windows.Forms.MessageBox]::Show($panel,'No report confirmed. Reopen the register and check skipped files and write access.','Export failed') }
 })
 $panel.Controls.AddRange([Windows.Forms.Control[]]@($heading,$label,$filter,$view,$states,$list,$back,$export,$copy))
 $refreshRows={
  $list.BeginUpdate()
  try {
   $copy.Enabled=$false
   $list.Items.Clear()
   $query=$filter.Text.Trim().ToLowerInvariant()
   foreach($row in $snapshot.rows){
    if($view.SelectedIndex -eq 0 -and !$row.primary){continue}
    if($view.SelectedIndex -eq 1 -and !$row.followUp){continue}
    if($states.SelectedIndex -gt 0 -and $row.state -ne $states.Text){continue}
    if(!$row.businessId.Contains($query) -and !$row.serial.Contains($query)){continue}
    $entry=$list.Items.Add($row.state)
    [void]$entry.SubItems.Add($row.expires.Substring(0,16).Replace('T',' '))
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
  $copy.Enabled=($list.SelectedItems.Count -eq 1 -and $list.SelectedItems[0].Tag.primary -and $list.SelectedItems[0].Tag.state -in @('Current','Due soon'))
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
   $filter.Text='not-a-business'
   if($list.Items.Count){throw 'Search filter failed.'}
  } else { [void]$panel.ShowDialog($form) }
 } finally { $panel.Dispose() }
}
