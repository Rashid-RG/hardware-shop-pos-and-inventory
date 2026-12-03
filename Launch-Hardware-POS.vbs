Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
shell.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
host = fso.BuildPath(shell.CurrentDirectory, "installer-runtime\desktop-host\ARS-Distributors.exe")
If fso.FileExists(host) Then
    shell.Run Chr(34) & host & Chr(34) & " --launch", 1, False
Else
    shell.Run "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-local.ps1 -DesktopLaunch", 0, False
End If
