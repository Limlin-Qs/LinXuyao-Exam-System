@echo off
setlocal
title Stop Exam System
echo Stopping ports 4007 / 4107 ...
for %%p in (4007 4107) do (
  for /f "tokens=5" %%a in ('netstat -aon ^| findstr :%%p ^| findstr LISTENING') do taskkill /pid %%a /f >nul 2>&1
)
echo Done.
pause
