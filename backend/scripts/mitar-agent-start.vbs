' Starts the Mitar agent with no visible window (used by the "Hofesh Mitar Agent" scheduled task).
' Keep this file ASCII only.
Dim sh, here, cmd
Set sh = CreateObject("WScript.Shell")
here = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
cmd = "cmd /c cd /d """ & here & "..""" & " && node scripts\mitar-agent.js >> ""%USERPROFILE%\.hofesh-mitar\stdout.txt"" 2>&1"
sh.Run cmd, 0, False
