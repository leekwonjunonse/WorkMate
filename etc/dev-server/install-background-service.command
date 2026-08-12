#!/bin/bash
# WorkMate Board 백그라운드 서버 설치 (macOS 전용, 1회만 실행하면 됨)
#
# 이 스크립트를 한 번 실행하면:
#  - HTTP(5500)/HTTPS(5501) 서버가 지금 바로 백그라운드에서 실행됨
#  - 터미널 창을 닫아도 서버는 계속 켜져 있음 (launchd가 관리)
#  - 컴퓨터를 재시작하거나 로그아웃 후 다시 로그인해도 서버가 자동으로 다시 켜짐
#  - 서버가 죽으면 launchd가 자동으로 다시 살림(KeepAlive)
#
# 즉 이 파일을 딱 한 번 더블클릭하면, 그 뒤로는 서버를 켜고 끄는 걸 신경 쓸
# 필요 없이 브라우저에서 주소만 열면 됩니다.

set -e
cd "$(dirname "$0")"
CERT_DIR="$(pwd)"
PROJECT_ROOT="$(cd ../.. && pwd)"
PYTHON_BIN="$(command -v python3)"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
LOG_DIR="$HOME/Library/Logs/WorkMateBoard"
HTTP_LABEL="com.workmateboard.http"
HTTPS_LABEL="com.workmateboard.https"

if [ -z "$PYTHON_BIN" ]; then
  echo "✗ python3를 찾을 수 없습니다. Python 3가 설치되어 있는지 확인해주세요."
  read -p "아무 키나 누르면 창이 닫힙니다..." -n 1
  exit 1
fi

mkdir -p "$LAUNCH_AGENTS_DIR" "$LOG_DIR"

# HTTPS 자체서명 인증서가 없으면 최초 1회 생성(이후 재사용 - 재생성할 때마다
# 폰/다른 브라우저에서 인증서 경고를 다시 승인해야 하므로 한 번 만든 건 계속 씀)
if [ ! -f "$CERT_DIR/cert.pem" ] || [ ! -f "$CERT_DIR/key.pem" ]; then
  echo "HTTPS 인증서가 없어서 새로 만듭니다..."
  IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "127.0.0.1")
  cat > "$CERT_DIR/san.cnf" <<EOF
[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_req
prompt = no
[req_distinguished_name]
CN = $IP
[v3_req]
subjectAltName = @alt_names
[alt_names]
IP.1 = $IP
DNS.1 = localhost
EOF
  openssl req -x509 -newkey rsa:2048 -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" \
    -days 825 -nodes -config "$CERT_DIR/san.cnf" -extensions v3_req 2>&1 | tail -3
  rm -f "$CERT_DIR/san.cnf"
fi

# 기존에 설치된 서비스가 있으면 먼저 내려서 깨끗하게 재설치
launchctl unload "$LAUNCH_AGENTS_DIR/$HTTP_LABEL.plist" 2>/dev/null || true
launchctl unload "$LAUNCH_AGENTS_DIR/$HTTPS_LABEL.plist" 2>/dev/null || true

cat > "$LAUNCH_AGENTS_DIR/$HTTP_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$HTTP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PYTHON_BIN</string>
    <string>-m</string><string>http.server</string><string>5500</string>
    <string>--bind</string><string>0.0.0.0</string>
    <string>--directory</string><string>$PROJECT_ROOT</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG_DIR/http.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/http.error.log</string>
</dict>
</plist>
PLIST

cat > "$LAUNCH_AGENTS_DIR/$HTTPS_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$HTTPS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PYTHON_BIN</string>
    <string>$CERT_DIR/https_server.py</string>
    <string>5501</string>
    <string>$PROJECT_ROOT</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG_DIR/https.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/https.error.log</string>
</dict>
</plist>
PLIST

launchctl load -w "$LAUNCH_AGENTS_DIR/$HTTP_LABEL.plist"
launchctl load -w "$LAUNCH_AGENTS_DIR/$HTTPS_LABEL.plist"

sleep 1
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "127.0.0.1")

echo "=========================================="
echo " 설치 완료 - 서버가 항상 백그라운드에서 실행됩니다"
echo "=========================================="
echo " 이 PC:      http://127.0.0.1:5500/"
echo " 다른 기기:  https://$IP:5501/   (같은 Wi-Fi 필요)"
echo ""
echo " 이제부터 이 컴퓨터를 켤 때마다 서버가 자동으로 함께 켜집니다."
echo " 브라우저에서 위 주소로 접속만 하면 됩니다."
echo ""
echo " 끄고 싶으면 uninstall-background-service.command 를 실행하세요."
echo "=========================================="
read -p "아무 키나 누르면 창이 닫힙니다..." -n 1
