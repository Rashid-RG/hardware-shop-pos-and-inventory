# Keep maintenance actions reachable on small and high-DPI Windows displays.
# Presentation only: does not change recovery, backup or activation policy.
function Enable-ArsMaintenanceViewport([Windows.Forms.Form]$Form) {
 $Form.AutoScroll=$true
 $Form.FormBorderStyle='Sizable'
 $Form.MaximizeBox=$true
 $Form.Add_Shown({
  param($sender,$eventArgs)
  $area=[Windows.Forms.Screen]::FromControl($sender).WorkingArea
  $sender.MaximumSize=[Drawing.Size]::new($area.Width,$area.Height)
  $sender.Size=[Drawing.Size]::new(
   [Math]::Min($sender.Width,$area.Width),
   [Math]::Min($sender.Height,$area.Height))
  $sender.Location=[Drawing.Point]::new(
   ($area.Left+[int](($area.Width-$sender.Width)/2)),
   ($area.Top+[int](($area.Height-$sender.Height)/2)))
  $sender.TopMost=$true
  $sender.Activate()
  $sender.TopMost=$false
 })
}
