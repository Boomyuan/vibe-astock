@echo off
setlocal EnableExtensions
rem ============================================================================
rem  Vibe AStock v2 - desktop launcher
rem
rem  Double click:            draw the cover, start the service, open the browser
rem  VibeAStock.cmd -FromCmd  start text-only (the cover is already on screen)
rem  VibeAStock.cmd -Fast     skip the cover entirely
rem  VibeAStock.cmd -NoOpen   start the service but do not open the browser
rem
rem  Code page 65001 keeps the block glyphs intact; PATH is set explicitly
rem  because -File does not always inherit the PATH this window did set.
rem ============================================================================
title Vibe AStock v2
chcp 65001 >nul 2>&1
set "PATH=C:\Windows\system32;C:\Windows;C:\Windows\System32\Wbem;%PATH%"

set "REPO=D:\TRAN\vibe-astock"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "LAUNCHER=%REPO%\scripts\launcher\Start-VibeAStock.ps1"
set "COVER=%REPO%\scripts\launcher\Show-Cover.ps1"
set "PASS="

if /i "%~1"=="-FromCmd" set "PASS=%PASS% -FromCmd"
if /i "%~1"=="-Fast"    set "PASS=%PASS% -Fast"
if /i "%~1"=="-NoOpen"  set "PASS=%PASS% -NoOpen"

rem ---- cover (this very window; a second console would mean a second window) --
if /i "%~1"=="-FromCmd" goto run
if /i "%~1"=="-Fast"    goto run
if not exist "%COVER%"  goto run
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%COVER%"

:run
call "%PS%" -NoProfile -ExecutionPolicy Bypass -File "%LAUNCHER%" %PASS%
