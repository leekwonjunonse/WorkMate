#!/bin/bash
# WorkMate Board 로컬 개발서버 원클릭 실행
# 더블클릭하면 터미널이 열리면서 HTTP(5500)/HTTPS(5501) 서버가 같은 Wi-Fi의
# 다른 기기(폰 등)에서도 접속 가능하게 뜹니다. 이 창을 닫으면 서버도 같이 꺼집니다.

set -e
cd "$(dirname "$0")"
PROJECT_ROOT="$(cd ../.. && pwd)"
CERT_DIR="$(pwd)"

# install-background-service.command로 이미 백그라운드 서비스가 설치돼 있으면
# 이 스크립트와 포트(5500/5501)가 충돌한다 - 5500이 이미 떠 있으면 아래에서
# 죽인 뒤 launchd가 KeepAlive로 곧바로 다시 살리기 때문에, 이 스크립트가 새로
# 띄운 서버가 그 직후 "주소 사용 중" 에러로 죽어버린다. 조용히 실패하는 대신
# 미리 알려준다.
if launchctl list 2>/dev/null | grep -q com.workmateboard; then
  echo "⚠ 백그라운드 서버가 이미 설치되어 항상 켜져 있는 상태입니다"
  echo "  (install-background-service.command로 설치됨)."
  echo "  이미 http://127.0.0.1:5500/ 및 https://<이 컴퓨터 LAN IP>:5501/ 로"
  echo "  접속 가능하니 이 창을 쓸 필요가 없습니다."
  echo "  그래도 이 창에서 수동으로 다시 켜고 싶다면(임시 테스트 등), 먼저"
  echo "  uninstall-background-service.command 를 실행해 백그라운드 서비스를 끄세요."
  read -p "그래도 계속하려면 아무 키나, 취소하려면 Ctrl+C..." -n 1
  echo ""
fi

cleanup() {
  echo ""
  echo "서버를 종료합니다..."
  [ -n "$HTTP_PID" ] && kill "$HTTP_PID" 2>/dev/null
  [ -n "$HTTPS_PID" ] && kill "$HTTPS_PID" 2>/dev/null
}
trap cleanup EXIT INT TERM

# 기존에 떠 있던 서버가 있으면 정리
lsof -ti:5500 -sTCP:LISTEN 2>/dev/null | xargs -r kill 2>/dev/null
lsof -ti:5501 -sTCP:LISTEN 2>/dev/null | xargs -r kill 2>/dev/null
sleep 0.5

# HTTPS 자체서명 인증서가 없으면 최초 1회 생성(이후엔 재사용 - 재생성할
# 때마다 폰에서 인증서 경고를 다시 승인해야 하므로 한 번 만든 건 계속 씀)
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
fi

python3 -m http.server 5500 --bind 0.0.0.0 --directory "$PROJECT_ROOT" > /tmp/workmate_http.log 2>&1 &
HTTP_PID=$!

python3 "$CERT_DIR/https_server.py" 5501 "$PROJECT_ROOT" > /tmp/workmate_https.log 2>&1 &
HTTPS_PID=$!

sleep 1
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "127.0.0.1")

echo "=========================================="
echo " WorkMate Board 로컬 개발서버 실행 중"
echo "=========================================="
echo " 이 PC:      http://127.0.0.1:5500/"
echo " 다른 기기:  https://$IP:5501/   (같은 Wi-Fi 필요)"
echo ""
echo " ⚠ HTTPS는 자체서명 인증서라 처음 열면 경고가 뜹니다."
echo "   '고급' → '웹사이트로 이동'을 눌러 진행하세요."
echo "   (비밀번호 등록 등 암호화 기능은 HTTPS 쪽에서만 동작합니다)"
echo ""
echo " 이 창을 닫거나 Ctrl+C를 누르면 서버가 종료됩니다."
echo "=========================================="

wait
