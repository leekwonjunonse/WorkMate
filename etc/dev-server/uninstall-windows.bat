@echo off
rem WorkMate Board 백그라운드 서버 제거 (install-windows.bat으로 설치한 것을 되돌림)

cd /d "%~dp0"

schtasks /Delete /TN "WorkMateBoardServer" /F >nul 2>nul

powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'http_server\.py' -or $_.CommandLine -match 'https_server\.py' -or $_.CommandLine -match 'app\.main:app' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"

del /q "run_http.bat" >nul 2>nul
del /q "run_https.bat" >nul 2>nul
del /q "run_api_http.bat" >nul 2>nul
del /q "run_api_https.bat" >nul 2>nul
del /q "run_servers.vbs" >nul 2>nul

echo ==========================================
echo  제거 완료 - 백그라운드 서버가 더 이상 자동으로 켜지지 않습니다
echo ==========================================
echo  남아있는 것(필요 없으면 직접 지워도 됩니다):
echo   - 로그: %cd%\http.log, %cd%\https.log, %cd%\api_http.log, %cd%\api_https.log
echo   - 인증서(정적파일용): %cd%\cert.pem, %cd%\key.pem
echo   - 인증서(백엔드 API용): ..\..\server\cert.pem, ..\..\server\key.pem
echo   - 백엔드 가상환경(venv): ..\..\server\.venv (용량 커서 자동 삭제 안 함)
echo.
echo  다시 켜고 싶으면 install-windows.bat 를 다시 실행하세요.
echo ==========================================
pause
