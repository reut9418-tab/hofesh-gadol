@echo off
rem Registers the Mitar agent as a scheduled task that starts at logon and runs hidden, then starts it now.
rem Run once on the office computer (double-click). Keep this file ASCII only.
set TASK=Hofesh Mitar Agent
set VBS=%~dp0mitar-agent-start.vbs
schtasks /end /tn "%TASK%" >nul 2>&1
taskkill /f /fi "WINDOWTITLE eq mitar-agent*" >nul 2>&1
schtasks /create /f /tn "%TASK%" /sc onlogon /rl limited /tr "wscript.exe \"%VBS%\"" || goto :fail
schtasks /run /tn "%TASK%" || goto :fail
echo.
echo Mitar agent installed and started. Log: %USERPROFILE%\.hofesh-mitar\log.txt
exit /b 0
:fail
echo Installation failed.
exit /b 1
