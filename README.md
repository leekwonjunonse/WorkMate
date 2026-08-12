# WorkMate Board — 서버 없이(로컬) 모드 배포판

계정 서버 없이, 이 PC(또는 회사 폴더)에서 직접 고른 폴더 하나에만 업무 데이터를 저장하는 버전입니다.

## 시작하는 법

1. 이 폴더 전체를 원하는 위치에 압축 해제합니다.
2. `etc/dev-server/install-windows.bat`을 더블클릭합니다 (최초 1회만).
   - Windows가 "PC 보호" 경고를 띄우면 "추가 정보" → "실행"
   - Python이 없으면 안내에 따라 설치 후 다시 실행
3. 브라우저(Chrome/Edge)에서 `http://127.0.0.1:5500/local.html` 접속
4. 자세한 사용법은 `docs/manual-local-mode.pdf`를 참고하세요.

## 참고

- `.bat` 실행 자체가 막힌 PC라면 `python setup.py`(최초) / `python start_servers.py`(이후)를 사용하세요.
- 이 배포판에는 계정 서버(서버 실행 모드) 구성요소가 포함되어 있지 않습니다. 여러 기기 자동 동기화가 필요하면 "서버 실행 모드 배포판"을 별도로 받으세요.
