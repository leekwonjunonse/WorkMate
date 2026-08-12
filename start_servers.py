"""
WorkMate Board 서버 강제 실행 스크립트 - .bat/.vbs 실행이 막힌 업무용 PC를
위한 순수 파이썬 실행 스크립트. etc/dev-server/install-windows.bat과 달리
배치 파일이나 vbs를 전혀 만들거나 실행하지 않고, 이 스크립트가 직접 4개
서버 프로세스(정적파일 HTTP 5500/HTTPS 5501, 백엔드 API HTTP 8000/HTTPS 8001)를
subprocess로 띄운다. 로그온 시 자동 실행(작업 스케줄러 등록)은 하지 않는다 -
필요할 때마다 이 스크립트를 다시 실행하면 된다.

실행한 프로세스의 PID를 .server_pids.json에 남겨서 stop_servers.py가 정확히
이 프로세스들만 찾아 종료할 수 있게 한다(taskkill은 관리자 권한 없이도 본인이
띄운 프로세스는 종료할 수 있다).

사용법(프로젝트 최상위 폴더에서): python start_servers.py
"""
import datetime
import ipaddress
import json
import os
import socket
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
STATIC_DIR = PROJECT_ROOT / "etc" / "dev-server"
SERVER_DIR = PROJECT_ROOT / "server"
PID_FILE = PROJECT_ROOT / ".server_pids.json"
ADDRESS_FILE = PROJECT_ROOT / "server_address.txt"


def get_lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


# etc/dev-server/install_windows.py, server/certs.py와 같은 로직 - 작은
# 함수라 파일별로 복제해서 쓴다(server/app/main.py의 _get_lan_ip와 동일한
# 이유 - 패키지 경계를 넘는 import보다 이쪽이 더 단순하고, 이 스크립트를
# 다른 파일 변경에 영향받지 않는 독립 실행형으로 유지할 수 있다).
def ensure_cert(cert_dir: Path, common_name: str):
    cert_path = cert_dir / "cert.pem"
    key_path = cert_dir / "key.pem"
    if cert_path.exists() and key_path.exists():
        return
    try:
        import cryptography  # noqa: F401
    except ImportError:
        print(f"[{cert_dir.name}] HTTPS 인증서 생성용 패키지(cryptography)를 설치합니다...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "--user", "-q", "cryptography"])

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
    san = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(common_name)), x509.DNSName("localhost")])
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(datetime.datetime.utcnow())
        .not_valid_after(datetime.datetime.utcnow() + datetime.timedelta(days=825))
        .add_extension(san, critical=False)
        .sign(key, hashes.SHA256())
    )
    cert_dir.mkdir(parents=True, exist_ok=True)
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(
        key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    print(f"[{cert_dir.name}] 인증서 생성 완료")


def start(label, args, cwd, log_path):
    log_f = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen(
        args,
        cwd=str(cwd),
        stdout=log_f,
        stderr=subprocess.STDOUT,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    print(f"  [{label}] 시작됨 (PID {proc.pid}, 로그: {log_path})")
    return proc.pid


def main():
    venv_python = SERVER_DIR / ".venv" / "Scripts" / "python.exe"
    if not venv_python.exists():
        print("⚠ server/.venv 가 없습니다. 먼저 아래를 실행해주세요:")
        print("  cd server")
        print("  python -m venv .venv")
        print(r"  .venv\Scripts\python.exe -m pip install -r requirements.txt")
        sys.exit(1)

    ip = get_lan_ip()
    print("인증서 확인 중...")
    ensure_cert(STATIC_DIR, ip)
    ensure_cert(SERVER_DIR, ip)

    print("서버 4개를 백그라운드로 시작합니다...")
    pids = {
        "static_http": start(
            "정적파일 HTTP :5500",
            [sys.executable, str(STATIC_DIR / "http_server.py"), "5500", "."],
            PROJECT_ROOT,
            STATIC_DIR / "http.log",
        ),
        "static_https": start(
            "정적파일 HTTPS :5501",
            [sys.executable, str(STATIC_DIR / "https_server.py"), "5501", "."],
            PROJECT_ROOT,
            STATIC_DIR / "https.log",
        ),
        "api_http": start(
            "백엔드 API HTTP :8000",
            [str(venv_python), "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"],
            SERVER_DIR,
            SERVER_DIR / "api_http.log",
        ),
        "api_https": start(
            "백엔드 API HTTPS :8001",
            [
                str(venv_python), "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001",
                "--ssl-certfile", "cert.pem", "--ssl-keyfile", "key.pem",
            ],
            SERVER_DIR,
            SERVER_DIR / "api_https.log",
        ),
    }

    PID_FILE.write_text(json.dumps(pids, indent=2), encoding="utf-8")

    banner = (
        "==========================================\n"
        " 서버 4개 실행 완료\n"
        "==========================================\n"
        " 이 PC:      http://127.0.0.1:5500/\n"
        f" 다른 기기:  https://{ip}:5501/   (같은 Wi-Fi 필요)\n"
        " 종료하려면: python stop_servers.py\n"
        " 문제가 있으면 etc/dev-server/*.log, server/*.log 확인\n"
        "==========================================\n"
    )
    print(banner)
    # 콘솔 창을 닫으면 위 배너는 다시 볼 수 없다 - 나중에 주소를 다시 확인할
    # 수 있도록 파일로도 남겨둔다(실행할 때마다 최신 IP로 덮어씀).
    ADDRESS_FILE.write_text(banner, encoding="utf-8")
    print(f" (주소는 {ADDRESS_FILE.name} 파일에도 저장됨 - 나중에 다시 확인 가능)")


def _pause_before_exit():
    # 더블클릭으로 실행하면(터미널을 미리 열어두지 않은 경우) 에러가 나서
    # sys.exit()되는 순간 cmd 창 자체가 닫혀버려 메시지를 읽을 새가 없다
    # (실제로 겪은 문제 - server/.venv 미설치 에러 메시지가 뜨자마자 창이
    # 사라짐). 성공/실패 어느 쪽이든 Enter를 누르기 전까진 창이 안 닫히게 한다.
    if os.name == "nt":
        try:
            input("\n계속하려면 Enter 키를 누르세요...")
        except EOFError:
            pass


if __name__ == "__main__":
    try:
        main()
    finally:
        _pause_before_exit()
