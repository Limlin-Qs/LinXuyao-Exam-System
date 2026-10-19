@echo off
setlocal
title LinXuyao Exam System

rem Already running? just open browser
curl -s -o nul -m 2 http://localhost:4107
if %errorlevel%==0 goto :open

echo [Exam System] starting backend 4007 / frontend 4107, first start takes 10-30s...
start /b cmd /c "cd /d D:\LinXuyao-Exam-System\backend && npm run start:dev > ..\backend.log 2>&1"
start /b cmd /c "cd /d D:\LinXuyao-Exam-System\frontend && npm run dev > ..\frontend.log 2>&1"

set /a tries=0
:waitloop
curl -s -o nul -m 2 http://localhost:4107
if %errorlevel%==0 goto :ready
set /a tries+=1
if %tries% geq 60 goto :fail
timeout /t 2 /nobreak >nul
goto :waitloop

:fail
echo Startup timeout. Check backend.log / frontend.log in project root.
pause
exit /b 1

:ready
echo Ready.
:open
start "" "http://localhost:4107"
