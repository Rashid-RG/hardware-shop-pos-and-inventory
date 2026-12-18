# Branded Windows Forms setup pages. Installation logic remains in setup-wizard.ps1.
Add-Type -AssemblyName System.Drawing
# Windows taskbar progress is best-effort: installation must not depend on Explorer.
try {
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ArsSetupTaskbar {
 [ComImport, Guid("56FDF344-FD6D-11D0-958A-006097C9A090")] private class Taskbar {}
 [ComImport, Guid("EA1AFB91-9E28-4B86-90E9-9E9F8A5EEA84"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 private interface ITaskbarList3 {
  void HrInit(); void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h);
  void MarkFullscreenWindow(IntPtr h, [MarshalAs(UnmanagedType.Bool)] bool full);
  void SetProgressValue(IntPtr h, ulong completed, ulong total);
  void SetProgressState(IntPtr h, uint state);
 }
 public static void Update(IntPtr h, int completed, int state) {
  object obj=null;
  try {
   obj=new Taskbar(); var api=(ITaskbarList3)obj; api.HrInit();
   api.SetProgressState(h,(uint)state);
   if(state==2 || state==4 || state==8) api.SetProgressValue(h,(ulong)completed,5);
  } catch {} finally { if(obj!=null && Marshal.IsComObject(obj)) Marshal.ReleaseComObject(obj); }
 }
}
'@ -ErrorAction Stop
} catch {}
function Set-ArsTaskbar($form,[int]$completed,[int]$state) {
 try { if ($form -and -not $form.IsDisposed) { [ArsSetupTaskbar]::Update($form.Handle,$completed,$state) } } catch {}
}
function New-ArsSetupForm([string]$heading) {
 $form=New-Object Windows.Forms.Form
 $form.Text=$title
 $form.ClientSize=New-Object Drawing.Size(640,440)
 $form.AutoScaleMode='Dpi'
 $form.StartPosition='CenterScreen'
 $form.FormBorderStyle='FixedDialog'
 $form.MaximizeBox=$false
 $form.MinimizeBox=$true
 $form.ShowInTaskbar=$true
 $iconPath=Join-Path $root 'public\ars-desktop.ico'
 if (Test-Path -LiteralPath $iconPath -PathType Leaf) {
  try {
   $setupIcon=New-Object Drawing.Icon($iconPath)
   $form.Icon=$setupIcon
   $form.Add_Disposed({$setupIcon.Dispose()}.GetNewClosure())
  } catch {}
 }
 $form.Add_Shown({param($sender,$eventArgs) $sender.TopMost=$true; $sender.Activate(); $sender.TopMost=$false })
 $form.Font=New-Object Drawing.Font('Segoe UI',10)
 $form.BackColor=[Drawing.Color]::White
 $header=New-Object Windows.Forms.Label
 $header.SetBounds(24,86,592,38)
 $header.Font=New-Object Drawing.Font('Segoe UI',19,[Drawing.FontStyle]::Bold)
 $header.ForeColor=[Drawing.Color]::FromArgb(16,29,50)
 $header.Text=$heading
 $form.Controls.Add($header)
 # Original recovered corporate wordmark; obsolete slogan excluded.
 $bytes=[Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAUoAAABRAgMAAADJIQd6AAAADFBMVEX///8LRn7ykhCgvtihz+PBAAAFQklEQVR42u2YP4gcVRzHP/vebTIMc16K80BUmCouYjGcHIgQb2zEwmIN7Mbi5E6IWJhiG7uAD7GyslILiw0Ectw1lpJqgk2wkEEwbDlCICGk2CPjMWFvZizevPlzt97tXbbzftXOzJvv+/35/r6/Nwvndm5ztPU8z/MDAPlXb7O8GQB5fjqoPIcFgB/6AONLsKrY37gNwIP+q0BfnA6zL6D2yg2QLjAxN6LTRyxJC0wFGssGyHwAApypb+Xjk4AXqp8ZWAB4QXPfhtn9ybGAlvZTFpcBQSPmZPpb7jGIGTTyiZIKe5siZoWErHC9suTkpGrMfHf3LpAhbsmouelRC4+Bc4g1Zgawp8ChDSPtiqzWNMyb1U8L8CFhGeIqXFOr9cYrqtkvhgZjvc7VmI5JvXco20rfXlu5Bu3eBrJ3bWnI+mKvy2JvQLs3YG3l8wG0e/6aYnFlI2nWKEJB2KiaRwJIl2yARYJNelnRD4AOER6hdOEReEgX7vO8REiKpGmup7u3S6YBsAo8BSQdDqp1EKFWgSwAvoNFBeOmn4FoVMBhX7vCEJgQA0PGUa1vA/yhTnBEh7ADbKE0pocLUqXAo0PMAKTSLCNDoYwbAaCErpen9xg26w7YWEC2GZTcfl1X2YZtCFKQCP9N2I51+SSphB0FBCiU0nJhMJfy/D7LAPs/VhKhEiJIuCgVCsXvtLmHaJXstTIutraK1S34LAJfY0Y86PcVXUZA9oWpeajf9HjIFh4+2ywbUcmAjNghLtrK3v2I3B81Y0f4uvzZwNzxMwL8CEUIuER0m9l2jaAo/ibhgBhRYOoUvgK5AnhoQncJgED4tW0LijkoEkKx08UjBAI83MLDys+nwDtVp0cQVqXV0pGWupII8FB7LV8OQSKoRVFhToBnjw2Hy9aWkOdj7d8BoOPzUojwYf1PhaJS7rTAVJWy/fak0g/f4m1SyPr9LSCGsdEGJ7J0k1xZ0ey1ICj7SwCI3d27RVrv/VoJT1wT0RBRV6RA+yR/qsmVMA0tivztmfXPqm4QjcmZFY3umv2Uha2K/o/rKn50fAc1lbSxnNo0DMrRoVwkMR2wlUlIWuvNzFwt5UFDdFONYO/s7OwovOJBCEhCMlyGvHELAbg6Wj0Wan76l/uqOYQVxLDXarVaPkPwjHBlKN4iRIlvUUfmnqgrpSn41LOCKoa0KrR2hJK0m4s6uBrTqQL2asyywK8Nc1trX1RSHvyMGElatJI0T0UZq9C9JGvpcI2K9q7R4TUTY2qo7Rwe2AGhxkyqeTuBVV0xh1iXIwYkbSKtU0VmrLLOC1iAIiXT8t3kUki2mbrN7IYwYZUYn28OHSIswCGsDkMDGzMIPFxNKAv2P0FrM7imKbJPXVyJuKK5+3XZYsDzrxSxpr3i0Ycc8bNY2C2PRTGoFBLo2qRF9UYm08vEhYuBZkJW51JxAsorkaw9DADh6zGsTBrDo03olvNclNkwVGiXo6Na22aIi29GtZ6fXVKgg6PlYwSiViPTPiOA69XWKfj8AVxH0cUlophovuGO+N4wbB/aU+SDtNc7erL+p3ezuljsbVC/ullfF5x/wp3buc3LWmf8F+HL5vXLLf+FMN+78R/u9c6IOQ2w3QUmvwBXF06NKe80oN6/9ML5fOnn6vcHl+ZRowqx/fF86l5GfSLgzJhPCgVf8efFzyLskitzwNROzhL0rJjayZl9nAXz3cHseZwR80kAXOjOUUPkndOGfSKmvHMGJ4/HFNtncXLq91Fpj0GcBbL8/2+KrXHh6pkEe+GYZ6dj0Ln93+1fWD6gy8gn5sYAAAAASUVORK5CYII=')
 $stream=New-Object IO.MemoryStream(,$bytes)
 try {
  $original=[Drawing.Image]::FromStream($stream)
  try { $logo=New-Object Drawing.Bitmap($original) } finally { $original.Dispose() }
 } finally { $stream.Dispose() }
 $picture=New-Object Windows.Forms.PictureBox
 $picture.SetBounds(24,12,280,69)
 $picture.SizeMode='Zoom'
 $picture.Image=$logo
 $form.Controls.Add($picture)
 $form.Add_Disposed({ $logo.Dispose() }.GetNewClosure())
 $form
}
function Add-ArsSetupButton($form,[string]$label,[int]$x,[string]$result) {
 $button=New-Object Windows.Forms.Button
 $button.Text=$label
 $button.FlatStyle='Flat'
 $button.FlatAppearance.BorderColor=[Drawing.Color]::FromArgb(190,198,208)
 if ($result -eq 'OK') {
  $button.BackColor=[Drawing.Color]::FromArgb(251,191,36)
  $button.ForeColor=[Drawing.Color]::FromArgb(16,29,50)
  $button.Font=New-Object Drawing.Font('Segoe UI',10,[Drawing.FontStyle]::Bold)
 }
 $button.SetBounds($x,362,132,48)
 $button.DialogResult=[Windows.Forms.DialogResult]$result
 $form.Controls.Add($button)
 $button
}
function Show-ArsSetupPage([string]$heading,[string]$message,[string]$next='Next',[switch]$Agreement) {
 $form=New-ArsSetupForm $heading
 try {
  # Recovery details, installation paths and update status must remain readable.
  $body=New-Object Windows.Forms.TextBox
  $body.Multiline=$true
  $body.ReadOnly=$true
  $body.ScrollBars='Vertical'
  $body.WordWrap=$true
  $body.BorderStyle='None'
  $body.BackColor=[Drawing.Color]::White
  $body.SetBounds(26,138,586,190)
  $body.Text=$message
  $body.TabStop=$true
  $body.AccessibleName=$heading
  $body.ForeColor=[Drawing.Color]::FromArgb(46,60,75)
  $body.SelectionLength=0
  $form.Controls.Add($body)
  $ok=Add-ArsSetupButton $form $next 482 'OK'
  $cancelLabel=if ($heading -eq 'Installation completed') {'Open later'} else {'Cancel'}
  $cancel=Add-ArsSetupButton $form $cancelLabel 338 'Cancel'
  $ok.SetBounds(302,362,312,48)
  $cancel.SetBounds(158,362,132,48)
  $form.CancelButton=$cancel
  $form.AcceptButton=$ok
  $form.ActiveControl=$cancel
  if ($Agreement) {
   $body.Height=158
   $accept=New-Object Windows.Forms.RadioButton
   $accept.Text='I accept the installation conditions'
   $accept.SetBounds(26,298,580,26)
   $decline=New-Object Windows.Forms.RadioButton
   $decline.Text='I do not accept the installation conditions'
   $decline.SetBounds(26,326,580,26)
   $decline.Checked=$true
   $form.Controls.Add($accept)
   $form.Controls.Add($decline)
   $ok.Enabled=$false
   $accept.Add_CheckedChanged({$ok.Enabled=$accept.Checked}.GetNewClosure())
  }
  if ($script:progressForm -and -not $script:progressForm.IsDisposed) {
   $form.ShowInTaskbar=$false
   $form.StartPosition='CenterParent'
   return $form.ShowDialog($script:progressForm) -eq [Windows.Forms.DialogResult]::OK
  }
  return $form.ShowDialog() -eq [Windows.Forms.DialogResult]::OK
 } finally { $form.Dispose() }
}
function Open-ArsProgress {
 if ($script:progressForm -and -not $script:progressForm.IsDisposed) { return }
 $script:progressForm=New-ArsSetupForm 'Installing RS Nextward ERP'
 $script:progressForm.ControlBox=$true
 $script:progressText=New-Object Windows.Forms.Label
 $script:progressText.SetBounds(26,136,586,48)
 $script:progressText.Font=New-Object Drawing.Font('Segoe UI',13,[Drawing.FontStyle]::Bold)
 $script:progressForm.Controls.Add($script:progressText)
 $script:progressSummary=New-Object Windows.Forms.Label
 $script:progressSummary.SetBounds(26,190,586,25)
 $script:progressForm.Controls.Add($script:progressSummary)
 $script:progressBar=New-Object Windows.Forms.ProgressBar
 $script:progressBar.SetBounds(26,218,586,24)
 $script:progressBar.Maximum=5
 $script:progressForm.Controls.Add($script:progressBar)
 $activityLabel=New-Object Windows.Forms.Label
 $activityLabel.Text='Current task'
 $activityLabel.SetBounds(26,260,586,23)
 $script:progressForm.Controls.Add($activityLabel)
 $script:stageActivity=New-Object Windows.Forms.ProgressBar
 $script:stageActivity.SetBounds(26,286,586,12)
 $script:stageActivity.Style='Marquee'
 $script:stageActivity.MarqueeAnimationSpeed=30
 $script:progressForm.Controls.Add($script:stageActivity)
 $script:elapsedText=New-Object Windows.Forms.Label
 $script:elapsedText.SetBounds(26,307,586,26)
 $script:elapsedText.Text='Preparing the current task...'
 $script:progressForm.Controls.Add($script:elapsedText)
 $note=New-Object Windows.Forms.Label
 $note.Text='Keep this window open. Setup will tell you when it is safe to close it.'
 $note.ForeColor=[Drawing.Color]::DimGray
 $note.SetBounds(26,352,586,48)
 $script:progressForm.Controls.Add($note)
 $script:progressForm.Add_FormClosing({param($sender,$eventArgs) if ($eventArgs.CloseReason -eq [Windows.Forms.CloseReason]::UserClosing) { $eventArgs.Cancel=$true }})
 $script:progressForm.Show()
 $script:progressForm.Activate()
 Set-ArsTaskbar $script:progressForm 0 1
 [Windows.Forms.Application]::DoEvents()
}
function Set-ArsProgress([int]$completed,[string]$stage) {
 $script:progressText.Text=$stage
 $script:progressBar.Value=$completed
 if ($completed -eq 0) { Set-ArsTaskbar $script:progressForm 0 1 } else { Set-ArsTaskbar $script:progressForm $completed 2 }
 $script:progressSummary.Text=('Setup progress: {0} of 5 steps complete ({1}%)' -f $completed,($completed*20))
 $script:stageActivity.Style='Marquee'
 $script:stageActivity.MarqueeAnimationSpeed=30
 $script:elapsedText.Text='Preparing the current task...'
 if ($completed -eq 5) {
  $script:stageActivity.Style='Blocks'
  $script:stageActivity.Value=100
  $script:elapsedText.Text='All five steps are complete.'
 }
 [Windows.Forms.Application]::DoEvents()
}
function Close-ArsProgress {
 if ($script:progressForm) { Set-ArsTaskbar $script:progressForm 0 0; $script:progressForm.Dispose(); $script:progressForm=$null }
}

function Select-ArsSetupDestination {
 $form=New-ArsSetupForm 'Choose installation location'
 try {
  $label=New-Object Windows.Forms.Label
  $label.SetBounds(26,138,586,48)
  $label.Text='Use the recommended folder unless you need another local drive. Setup adds an ARS Distributor subfolder.'
  $form.Controls.Add($label)
  $pathBox=New-Object Windows.Forms.TextBox
  $pathBox.SetBounds(26,200,450,30)
  $pathBox.AccessibleName='Installation folder'
  $pathBox.Text=$env:LOCALAPPDATA
  $form.Controls.Add($pathBox)
  $browse=New-Object Windows.Forms.Button
  $browse.Text='Browse...'
  $browse.SetBounds(486,198,130,32)
  $browse.Add_Click({
   $picker=New-Object Windows.Forms.FolderBrowserDialog
   try {
    $picker.Description='Select the parent installation folder'
    $picker.SelectedPath=$pathBox.Text
    if ($picker.ShowDialog($form) -eq [Windows.Forms.DialogResult]::OK) { $pathBox.Text=$picker.SelectedPath }
   } finally { $picker.Dispose() }
  }.GetNewClosure())
  $form.Controls.Add($browse)
  $reset=New-Object Windows.Forms.Button
  $reset.Text='Use recommended folder'
  $reset.SetBounds(26,244,226,36)
  $reset.Add_Click({$pathBox.Text=$env:LOCALAPPDATA}.GetNewClosure())
  $form.Controls.Add($reset)
  $mailOption=New-Object Windows.Forms.CheckBox
  $mailOption.Text='Use a TEST email setup file'
  $mailOption.SetBounds(268,244,340,36)
  $mailOption.Checked=$false
  $mailOption.Enabled=-not (Test-Path -LiteralPath (Join-Path $root 'rsn-pilot-mail.txt'))
  $form.Controls.Add($mailOption)
  $warning=New-Object Windows.Forms.Label
  $warning.SetBounds(26,290,586,62)
  $warning.ForeColor=[Drawing.Color]::DarkRed
  $form.Controls.Add($warning)
  $ok=Add-ArsSetupButton $form 'Continue' 482 'OK'
  $ok.DialogResult=[Windows.Forms.DialogResult]::None
  $ok.Add_Click({
   try {
    $raw=$pathBox.Text.Trim()
    if ($raw -notmatch '^[A-Za-z]:\\') {throw 'A local folder is required.'}
    $selected=[IO.Path]::GetFullPath($raw)
    if (-not (Test-Path -LiteralPath $selected -PathType Container)) {throw 'Folder unavailable.'}
    $pathBox.Text=$selected
    $form.DialogResult=[Windows.Forms.DialogResult]::OK
   } catch {
    $warning.Text='Choose an existing folder on this PC, or click Use recommended folder.'
    [void]$pathBox.Focus()
   }
  }.GetNewClosure())
  $cancel=Add-ArsSetupButton $form 'Cancel' 338 'Cancel'
  $form.AcceptButton=$ok
  $form.CancelButton=$cancel
  if ($script:progressForm -and -not $script:progressForm.IsDisposed) {
   $form.ShowInTaskbar=$false
   $form.StartPosition='CenterParent'
   $result=$form.ShowDialog($script:progressForm)
  } else { $result=$form.ShowDialog() }
  if ($result -ne [Windows.Forms.DialogResult]::OK) { return $null }
  $script:arsSelectMailProfile=$mailOption.Checked
  $parent=[IO.Path]::GetFullPath($pathBox.Text.Trim())
  if ($parent -notmatch '^[A-Za-z]:\\' -or -not (Test-Path -LiteralPath $parent -PathType Container)) { throw 'Choose an existing local installation folder.' }
  return (Join-Path $parent 'ARS Distributor')
 } finally { $form.Dispose() }
}
