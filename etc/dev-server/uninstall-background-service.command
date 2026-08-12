#!/bin/bash
# WorkMate Board 백그라운드 서버 제거
# install-background-service.command로 설치한 것을 되돌립니다.

cd "$(dirname "$0")"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
HTTP_LABEL="com.workmateboard.http"
HTTPS_LABEL="com.workmateboard.https"

launchctl unload -w "$LAUNCH_AGENTS_DIR/$HTTP_LABEL.plist" 2>/dev/null || true
launchctl unload -w "$LAUNCH_AGENTS_DIR/$HTTPS_LABEL.plist" 2>/dev/null || true
rm -f "$LAUNCH_AGENTS_DIR/$HTTP_LABEL.plist" "$LAUNCH_AGENTS_DIR/$HTTPS_LABEL.plist"

echo "=========================================="
echo " 제거 완료 - 백그라운드 서버가 더 이상 자동으로 켜지지 않습니다"
echo "=========================================="
echo " 남아있는 것(필요 없으면 직접 지워도 됩니다):"
echo "  - 로그: ~/Library/Logs/WorkMateBoard/"
echo "  - 인증서: $(pwd)/cert.pem, $(pwd)/key.pem"
echo ""
echo " 다시 켜고 싶으면 install-background-service.command 를 다시 실행하세요."
echo "=========================================="
read -p "아무 키나 누르면 창이 닫힙니다..." -n 1
