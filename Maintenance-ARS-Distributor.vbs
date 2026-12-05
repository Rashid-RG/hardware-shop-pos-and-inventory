Option Explicit
Dim shell, fso, root, ps, entry, result
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
ps = shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"
entry = root & "\scripts\windows-maintenance-center.ps1"
If Not fso.FileExists(ps) Or Not fso.FileExists(entry) Then
 MsgBox "Maintenance Center files are unavailable. Contact RS Nextward support.", 48, "RS Nextward"
 WScript.Quit 1
End If
On Error Resume Next
result = shell.Run(Chr(34) & ps & Chr(34) & " -NoProfile -STA -ExecutionPolicy Bypass -File " & Chr(34) & entry & Chr(34), 1, True)
If Err.Number <> 0 Or result <> 0 Then
 MsgBox "Maintenance Center could not start (exit code " & CStr(result) & "). Contact RS Nextward support. No update was requested by this launcher.", 48, "RS Nextward"
 WScript.Quit 1
End If
On Error GoTo 0
