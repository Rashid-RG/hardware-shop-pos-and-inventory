Option Explicit
Dim shell, fso, root, ps, entry, result, launchError
On Error Resume Next
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
If Err.Number <> 0 Then
 MsgBox "Windows could not initialize the ARS Maintenance Center launcher. Contact RS Nextward.", 48, "RS Nextward"
 WScript.Quit 1
End If
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
ps = shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"
entry = fso.BuildPath(root, "scripts\windows-maintenance-center.ps1")
If Err.Number <> 0 Or Not fso.FileExists(ps) Or Not fso.FileExists(entry) Then
 MsgBox "Maintenance Center files are unavailable. Contact RS Nextward support. No update was requested.", 48, "RS Nextward"
 WScript.Quit 1
End If
Err.Clear
result = -1
result = shell.Run(Chr(34) & ps & Chr(34) & " -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File " & Chr(34) & entry & Chr(34), 0, True)
launchError = Err.Number
Err.Clear
If launchError <> 0 Or result <> 0 Then
 MsgBox "Maintenance Center could not start or complete (exit code " & CStr(result) & "). Contact RS Nextward support. Do not reinstall or reset your database.", 48, "RS Nextward"
 WScript.Quit 1
End If
On Error GoTo 0
WScript.Quit 0
