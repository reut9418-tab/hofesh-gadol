' Starts the Mitar agent with no visible window (used by the "Hofesh Mitar Agent" scheduled task).
' Keep this file ASCII only.
Dim sh, here, logDir, cmd
Set sh = CreateObject("WScript.Shell")
here = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
logDir = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.hofesh-mitar"
cmd = "cmd /c (if not exist """ & logDir & """ mkdir """ & logDir & """) && cd /d """ & here & "..""" & " && node scripts\mitar-agent.js >> """ & logDir & "\stdout.txt"" 2>&1"
sh.Run cmd, 0, False
