# Dell TEST only. The verified installed owner channel handles authentication.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$tools=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\prepared-releases\1.1.12\scripts'
. (Join-Path $tools 'windows-setup-destination.ps1')
. (Join-Path $tools 'windows-maintenance-viewport.ps1')
[Windows.Forms.Application]::EnableVisualStyles()

function Show-ArsOwnerReview([Diagnostics.Process]$Worker) {
 $form=New-Object Windows.Forms.Form
 $form.Text='ARS Distributors  |  Owner recovery  |  TEST 1.1.12'
 $form.StartPosition='CenterScreen'
 $form.AutoScaleMode='Dpi'
 $form.ClientSize=[Drawing.Size]::new(590,370)
 $form.Font=[Drawing.Font]::new('Segoe UI',11)
 $form.BackColor=[Drawing.Color]::White
 Enable-ArsMaintenanceViewport $form
 $title=New-Object Windows.Forms.Label
 $title.SetBounds(0,0,590,70)
 $title.TextAlign='MiddleLeft'
 $title.Padding=[Windows.Forms.Padding]::new(18,0,0,0)
 $title.Font=[Drawing.Font]::new('Segoe UI',16,[Drawing.FontStyle]::Bold)
 $title.BackColor=[Drawing.Color]::FromArgb(21,45,75)
 $title.ForeColor=[Drawing.Color]::White
 $title.Text='Checking your installation'
 $info=New-Object Windows.Forms.Label
 $info.SetBounds(24,92,540,114)
 $info.UseMnemonic=$false
 $info.Text='Keep ARS closed and Docker running. Checks may take several minutes.'
 $box=New-Object Windows.Forms.TextBox
 $box.SetBounds(24,213,538,32)
 $box.UseSystemPasswordChar=$true
 $box.Visible=$false
 $box.ShortcutsEnabled=$false
 $bar=New-Object Windows.Forms.ProgressBar
 $bar.SetBounds(24,220,538,12)
 $bar.Style='Marquee'
 $notice=New-Object Windows.Forms.Label
 $notice.SetBounds(24,254,540,40)
 $notice.ForeColor=[Drawing.Color]::FromArgb(100,73,18)
 $notice.Text='Billing is paused. Do not repeat a sale or payment.'
 $next=New-Object Windows.Forms.Button
 $next.SetBounds(322,303,240,44)
 $next.FlatStyle='Flat'
 $next.BackColor=[Drawing.Color]::FromArgb(244,192,66)
 $next.Text='Please wait'
 $next.Enabled=$false
 $cancel=New-Object Windows.Forms.Button
 $cancel.SetBounds(24,303,138,44)
 $cancel.Text='Cancel'
 $cancel.Enabled=$false
 $form.Controls.AddRange(@($title,$info,$box,$bar,$notice,$next,$cancel))
 $state=@{done=$false;pending=$null;answer='';line=$Worker.StandardOutput.ReadLineAsync()}
 $timer=New-Object Windows.Forms.Timer
 $timer.Interval=120
 function Finish-Review([string]$Code){
  $timer.Stop()
  $state.done=$true
  $state.pending=$null
  $box.Clear();$box.Visible=$false;$bar.Visible=$false
  $next.Visible=$false
  $cancel.Enabled=$true;$cancel.Text='Close'
  $form.ControlBox=$true
  $form.AcceptButton=$null
  if ($Code -ceq 'ARCHIVED' -and $Worker.WaitForExit(5000) -and $Worker.ExitCode -eq 0) {
   $script:doneCode='ARCHIVED'
   $title.Text='Interruption archived'
   $notice.Text='No sales were replayed. Your backup has been retained.'
   $info.Text='Close this window. Use Open-1.1.12.cmd in the original update folder. Check System ready, the last invoice, stock and balances before billing.'
  } else {
   if ($Code -cnotmatch '^[A-Z-]{2,30}$' -or $Code -ceq 'ARCHIVED') {$Code='WINDOWS'}
   $script:doneCode=$Code
   $title.Text='Billing remains paused'
   $reason=switch ($Code) {
    'SERVICE-DISABLED' {'Owner recovery is not enabled for this TEST device.'}
    'CANCELLED' {'You cancelled the review.'}
    'ADMIN-LOGIN' {'The local ARS administrator login was not accepted.'}
    'INCIDENT' {'This interruption needs a different review.'}
    'INCIDENT-TIME' {'This interruption is outside the TEST recovery period.'}
    'ACCOUNT-SCOPE' {'The registered owner must be the only eligible administrator.'}
    'VERIFY-BACKUP' {'ARS could not verify the retained backup.'}
    'CREATE-BACKUP' {'The isolated backup check did not finish.'}
    'TIMEOUT' {'The sign-in or review expired.'}
    default {'ARS could not confirm that it is safe to reopen.'}
   }
   $info.Text=$reason+[System.Environment]::NewLine+'Keep ARS closed and retain all records and backups.'+[Environment]::NewLine+'STOP '+$Code
   $notice.Text='Share only the STOP code. Keep passwords and phone codes private.'
  }
 }
 function Send-Answer([string]$Value){
  if ($null -eq $state.pending -or $state.done) {return}
  $id=$state.pending
  $state.pending=$null
  $box.Clear();$box.Visible=$false
  $next.Enabled=$false;$cancel.Enabled=$false
  $form.AcceptButton=$null
  $next.Text='Please wait'
  $bar.Visible=$true
  $title.Text='Verifying your review'
  $info.Text='Keep this window open. ARS is checking the result.'
  try{
   $bytes=[Text.Encoding]::UTF8.GetBytes([string]$id+"`t"+$Value+"`n")
   $pipe=$Worker.StandardInput.BaseStream
   $pipe.Write($bytes,0,$bytes.Length);$pipe.Flush()
  }catch{Finish-Review 'WINDOWS'}
  finally{if ($bytes){[Array]::Clear($bytes,0,$bytes.Length)}}
 }
 $form.ControlBox=$false
 $form.Add_FormClosing({param($sender,$e) if (-not $state.done -and $e.CloseReason -eq 'UserClosing') {$e.Cancel=$true}})
 $cancel.Add_Click({if ($state.done) {$form.Close()} else {Send-Answer ''}})
 $next.Add_Click({
  if ($box.Visible) {
   if ($box.Text.Length -eq 0 -or ($box.MaxLength -eq 6 -and $box.Text -cnotmatch '^[0-9]{6}$')) {$box.Focus()|Out-Null;return}
   Send-Answer $box.Text
  } else {Send-Answer $state.answer}
 })
 $timer.Add_Tick({
  if ($state.done -or -not $state.line.IsCompleted) {return}
  try {
   $line=$state.line.GetAwaiter().GetResult()
   if (-not $line -or $line.Length -gt 512) {throw 'Unexpected output.'}
   $msg=$line|ConvertFrom-Json
   if ($msg.kind -ceq 'STOP') {Finish-Review ([string]$msg.code);return}
   if ($msg.kind -ceq 'ARCHIVED') {Finish-Review 'ARCHIVED';return}
   if ($null -ne $state.pending) {throw 'Unexpected prompt.'}
   $state.line=$Worker.StandardOutput.ReadLineAsync()
   if ($msg.kind -ceq 'CHECK') {
    if ($msg.code -cnotmatch '^[A-Z-]{2,30}$') {throw 'Invalid progress.'}
    $title.Text='Checking your shop'
    $info.Text=switch ($msg.code) {
     'SIGNED-BUILD' {'Verifying the installed software. This can take several minutes.'}
     'DOCKER' {'Checking the registered local database.'}
     'CREATE-BACKUP' {'Creating a backup and comparing all tables in an isolated restore. This may take several minutes.'}
     'OWNER' {'Preparing Google sign-in. Your browser may take up to 30 seconds to open after confirmation.'}
     'WRITER-PROBE' {'Checking that only one application can write to this database.'}
     default {'Checking '+$msg.code.ToLowerInvariant().Replace('-',' ')+'. Keep this window open.'}
    }
    return
   }
   if ($msg.id -isnot [int] -and $msg.id -isnot [long]) {throw 'Invalid prompt.'}
   $state.pending=$msg.id
   $state.answer=''
   $bar.Visible=$false
   $box.Clear()
   switch -CaseSensitive ($msg.kind) {
    'PASSWORD' {
     $title.Text='Sign in as the owner'
     $info.Text=if ($msg.correction -eq $true) {'Login was not accepted. Check Caps Lock and your keyboard layout. Enter your ARS administrator password once more.'} else {'Enter your local ARS administrator password. Your registered email was selected privately.'}
     $box.MaxLength=128;$box.Visible=$true;$next.Text='Verify password'
    }
    'BACKUP' {
     $title.Text='Protect your records'
     $info.Text='Create a fresh backup and compare every database table in an isolated restore? Your current database and previous backups will be kept.'
     $state.answer='BACKUP';$next.Text='Create and verify backup'
    }
    'REVIEW' {
     $title.Text='Check your records'
     foreach ($v in @($msg.invoices,$msg.credit,$msg.latest)) {if ($v -isnot [string] -or $v -cnotmatch '^[0-9]{1,18}(\.[0-9]{1,8})?$') {throw 'Invalid summary.'}}
     $info.Text="Invoices    $($msg.invoices)       Total    Rs. $($msg.credit)`r`nLatest invoice    Rs. $($msg.latest)`r`n`r`nConfirm only if you viewed pages or logged in. Cancel if any sale, payment, stock or account change is uncertain."
     $state.answer='RESUME';$next.Text='Records are correct'
    }
    'GOOGLE' {
     $title.Text='Verify your Google account'
     $info.Text='Use the original registered account in your browser. After Google confirms your identity, return to this window and select Continue.'
     $state.answer='CONTINUE';$next.Text='Continue'
    }
    'PHONE' {
     $title.Text='Approve this recovery'
     $info.Text='Enter the fresh six-digit code from your registered authenticator. Approves only this cloud account interruption and archives its evidence. No request is repeated.'
     $box.MaxLength=6;$box.Visible=$true;$next.Text='Approve recovery'
    }
    default {throw 'Unexpected prompt.'}
   }
   $next.Enabled=$true;$cancel.Enabled=$true
   if ($box.Visible) {$form.ActiveControl=$box;$form.AcceptButton=$next}
   else {$form.ActiveControl=$cancel}
  }catch{Finish-Review 'WINDOWS'}
 })
 try {$timer.Start();[void]$form.ShowDialog()}
 finally {$timer.Dispose();$box.Clear();$form.Dispose()}
}

$settings=New-Object Diagnostics.ProcessStartInfo
$settings.FileName=Resolve-ArsPlainNodeExecutable
$settings.WorkingDirectory=Split-Path -Parent $tools
$settings.Arguments='"'+(Join-Path $PSScriptRoot 'owner.mjs')+'"'
$settings.UseShellExecute=$false;$settings.CreateNoWindow=$true
$settings.RedirectStandardInput=$true;$settings.RedirectStandardOutput=$true
$settings.RedirectStandardError=$true
foreach ($key in @($settings.EnvironmentVariables.Keys)) {
 if ($key -match '^(NODE_|PG|SSL_CERT_|SSLKEYLOGFILE|ARS_RUNTIME_ROOT|ARS_REVIEW_SID)') {$settings.EnvironmentVariables.Remove($key)}
}
$workerProcess=[Diagnostics.Process]::Start($settings)
try {
 $discard=$workerProcess.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
 Show-ArsOwnerReview $workerProcess
}finally{
 $workerProcess.StandardInput.Close()
 $workerProcess.Dispose()
}

if ($script:doneCode -ceq 'ARCHIVED') {Write-Host 'ARCHIVED - Check System ready and your records before billing.'} else {Write-Host ('STOP - '+$script:doneCode)}
