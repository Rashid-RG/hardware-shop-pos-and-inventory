# Exercise modal controls only. Never invoke setup-wizard or install anything.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$root=Split-Path -Parent $PSScriptRoot
$title='RS Nextward setup controls test'
. (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')
$script:original=(Get-Command New-ArsSetupForm -CommandType Function).ScriptBlock
$script:failure=$null
function New-ArsSetupForm([string]$heading) {
 $window=& $script:original $heading
 $window.Add_Shown({
  param($sender,$eventArgs)
  try {
   $boxes=@($sender.Controls | Where-Object {$_ -is [Windows.Forms.TextBox]})
   if ($boxes.Count -ne 1) {throw 'Expected a single text area.'}
   if ($boxes[0].ReadOnly) {
    if ($sender.CancelButton.Text -ne 'Open later' -or $sender.AcceptButton.Text -ne 'Open app') {throw 'Completion controls missing.'}
    if ($boxes[0].ScrollBars -ne 'Vertical') {throw 'Long messages cannot scroll.'}
    $sender.CancelButton.PerformClick()
   } else {
    $boxes[0].Text='relative'
    $sender.AcceptButton.PerformClick()
    if ($sender.DialogResult -ne 'None') {throw 'An invalid path closed setup.'}
    $reset=@($sender.Controls | Where-Object {$_.Text -eq 'Use recommended folder'})
    if ($reset.Count -ne 1) {throw 'Missing recommended folder option.'}
    $reset[0].PerformClick()
    if ($boxes[0].Text -ne $env:LOCALAPPDATA) {throw 'Unexpected default folder.'}
    $sender.AcceptButton.PerformClick()
    if ($sender.DialogResult -ne 'OK') {throw 'Valid selection failed.'}
   }
  } catch {
   $script:failure=$_.Exception.Message
   $sender.DialogResult=[Windows.Forms.DialogResult]::Cancel
  }
 })
 return $window
}
$destination=Select-ArsSetupDestination
if ($script:failure) {throw $script:failure}
if ($destination -ne (Join-Path $env:LOCALAPPDATA 'ARS Distributor')) {throw 'Wrong destination.'}
if (Show-ArsSetupPage 'Installation completed' 'Synthetic completion only.' 'Open app') {throw 'Open later must not launch.'}
if ($script:failure) {throw $script:failure}
Write-Output 'WINDOWS SETUP CHOICES VERIFIED'
