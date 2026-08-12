@echo off
chcp 65001 > nul
rem WorkMate Board 백그라운드 서버 설치 (Windows)
rem 더블클릭 한 번이면 HTTP(5500)/HTTPS(5501) 서버가 백그라운드에서 실행되고,
rem 로그온할 때마다 자동으로 다시 켜지도록 등록됩니다. 실제 작업은 파이썬
rem 스크립트(install_windows.py)가 처리합니다 - 경로에 공백이 있어도 배치
rem 스크립트의 이스케이프 문제 없이 안전하게 처리하기 위함입니다.

cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel%==0 (
    python install_windows.py
    goto :done
)

where py >nul 2>nul
if %errorlevel%==0 (
    py install_windows.py
    goto :done
)

echo Python이 설치되어 있지 않습니다.
echo https://www.python.org/downloads/ 에서 설치 후 다시 실행해주세요.
echo 설치 화면에서 Add python.exe to PATH 체크박스를 꼭 선택하세요.

:done
pause
