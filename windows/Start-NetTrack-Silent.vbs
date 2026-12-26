' Starts NetTrack silently in the Windows background (no console window)
' Double-click this file after running Install-NetTrack.bat or installing Python requirements.
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
servicePy = fso.BuildPath(scriptDir, "nettrack_service.py")
shell.CurrentDirectory = fso.GetParentFolderName(scriptDir)
shell.Run "pythonw """ & servicePy & """", 0, False
