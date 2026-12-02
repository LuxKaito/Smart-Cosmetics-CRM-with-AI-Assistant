@echo off
rem Chay cac script trong tools\deploy tu PowerShell hoac cmd bang Git Bash.
rem   tools\deploy\lux server status ^| start ^| stop
rem   tools\deploy\lux deploy [backend^|frontend^|chatbot] [--no-backup]
rem   tools\deploy\lux tunnel
rem   tools\deploy\lux demo-tools start ^| stop ^| status [--local]
rem   tools\deploy\lux cleanup-prod [--apply ^| --email ^<dia chi^> [--confirm] ^| --resync]
rem   tools\deploy\lux demo-data shift-dates [--apply] ^| restock [--apply] ^| normalize [--apply] ^| history --email ^<dia chi^> [--apply]
rem Trong PowerShell, lenh "bash" tro toi WSL (khong co ban Linux nao duoc cai) nen khong chay duoc cac script nay.
setlocal
set "GITBASH=%ProgramFiles%\Git\bin\bash.exe"
if not exist "%GITBASH%" set "GITBASH=%LocalAppData%\Programs\Git\bin\bash.exe"
if not exist "%GITBASH%" (
  echo Khong tim thay Git Bash. Cai Git for Windows: https://git-scm.com/download/win
  exit /b 1
)
if "%~1"=="" (
  echo Dung: tools\deploy\lux ^<server^|deploy^|tunnel^|demo-tools^|demo-data^|cleanup-prod^|update^|up^|backup^> [tham so]
  exit /b 1
)
if not exist "%~dp0%~1.sh" (
  echo Khong co script %~1.sh trong tools\deploy
  exit /b 1
)
rem Lay thu muc va ten script truoc khi shift (shift doi ca %%0).
set "HERE=%~dp0"
set "SCRIPT=%~1"
shift
"%GITBASH%" "%HERE%%SCRIPT%.sh" %1 %2 %3 %4 %5
exit /b %errorlevel%
