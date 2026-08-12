"""
WorkMate Board 백그라운드 서버 설치 (Windows) - install-windows.bat이 호출하는
실제 설치 로직. 문자열 이스케이프가 까다로운 배치 스크립트 대신 파이썬으로
직접 처리한다(경로 자동 감지, HTTPS 인증서 생성, run_servers.vbs 생성, 작업
스케줄러 등록까지 전부 이 파일이 담당).
"""
import os
import sys
import socket
import subprocess


def get_lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


def kill_existing_servers():
    # 재설치 시 이전에 떠 있던 서버 프로세스를 정리한다(포트 충돌 방지).
    # Windows에는 명령줄 인자로 프로세스를 걸러 죽이는 표준 CLI가 없어서
    # PowerShell(WMI)로 커맨드라인을 직접 조회해 매칭한다. 정적 파일 서버
    # (http_server.py/https_server.py)뿐 아니라 백엔드 API(uvicorn app.main:app)도
    # 같이 잡아야 재설치 시 이전 백엔드 프로세스가 포트를 물고 있는 문제가 없다.
    ps_cmd = (
        "Get-CimInstance Win32_Process | "
        "Where-Object { $_.CommandLine -match 'http_server\\.py' -or "
        "$_.CommandLine -match 'https_server\\.py' -or "
        "$_.CommandLine -match 'app\\.main:app' } | "
        "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
    )
    subprocess.run(["powershell", "-NoProfile", "-Command", ps_cmd], capture_output=True)


def ensure_cert(cert_dir):
    cert_path = os.path.join(cert_dir, "cert.pem")
    key_path = os.path.join(cert_dir, "key.pem")
    if os.path.exists(cert_path) and os.path.exists(key_path):
        return

    try:
        import cryptography  # noqa: F401
    except ImportError:
        print("HTTPS 인증서 생성에 필요한 패키지를 설치합니다 (최초 1회)...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "--user", "-q", "cryptography"])

    from cryptography import x509
    from cryptography.x509.oid import NameOID
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    import datetime
    import ipaddress

    ip = get_lan_ip()
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, ip)])
    san = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(ip)), x509.DNSName("localhost")])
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
    with open(cert_path, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    with open(key_path, "wb") as f:
        f.write(
            key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.TraditionalOpenSSL,
                encryption_algorithm=serialization.NoEncryption(),
            )
        )


def ensure_backend_venv(server_dir, python_exe):
    # setup.py(방법 5)와 동일한 로직 - venv가 없으면 만들고, 백엔드 패키지를
    # 설치한다. 방법 4(이 스크립트)는 "더블클릭 한 번으로 끝"이 목표라, 방법 5처럼
    # 별도로 setup.py를 먼저 실행해두라고 요구하지 않고 여기서 직접 처리한다.
    venv_dir = os.path.join(server_dir, ".venv")
    venv_python = os.path.join(venv_dir, "Scripts", "python.exe")
    requirements = os.path.join(server_dir, "requirements.txt")

    if os.path.exists(venv_python):
        print("[백엔드] 가상환경(venv) 이미 있음 - 건너뜀")
    else:
        print("[백엔드] 가상환경(venv) 생성 중...")
        subprocess.run([python_exe, "-m", "venv", venv_dir], check=True)

    print("[백엔드] 패키지 설치 확인 중 (fastapi/uvicorn/pydantic/bcrypt/python-jose/python-dotenv 등)...")
    subprocess.run([venv_python, "-m", "pip", "install", "-q", "-r", requirements], check=True)
    return venv_python


def main():
    cert_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.abspath(os.path.join(cert_dir, "..", ".."))
    server_dir = os.path.join(project_root, "server")
    python_exe = sys.executable

    kill_existing_servers()
    venv_python = ensure_backend_venv(server_dir, python_exe)
    ensure_cert(cert_dir)
    ensure_cert(server_dir)  # 정적 파일 서버(5501)와 백엔드 API(8001)는 포트가 달라 인증서도 별도(server/certs.py 주석 참고)
    ip = get_lan_ip()

    http_log = os.path.join(cert_dir, "http.log")
    https_log = os.path.join(cert_dir, "https.log")
    api_http_log = os.path.join(cert_dir, "api_http.log")
    api_https_log = os.path.join(cert_dir, "api_https.log")
    http_server_py = os.path.join(cert_dir, "http_server.py")
    https_server_py = os.path.join(cert_dir, "https_server.py")
    http_bat = os.path.join(cert_dir, "run_http.bat")
    https_bat = os.path.join(cert_dir, "run_https.bat")
    api_http_bat = os.path.join(cert_dir, "run_api_http.bat")
    api_https_bat = os.path.join(cert_dir, "run_api_https.bat")
    vbs_path = os.path.join(cert_dir, "run_servers.vbs")

    # 경로에 공백(예: "Kim Chulsoo")이 있어도 안전하도록 각 경로를 큰따옴표로
    # 감싼 평범한 .bat 파일 2개를 먼저 만든다 - vbs 문자열 안에 cmd 명령을
    # 통째로 겹겹이 이스케이프해서 박아넣는 것보다 훨씬 덜 오류나기 쉽다.
    # http_server.py를 씀(맨 stdlib -m http.server 대신) - Windows 레지스트리에
    # .svg 등 MIME 타입이 등록돼 있지 않은 PC에서 Content-Type이 틀리게
    # 나가 Edge에서 아이콘 이미지가 깨지는 문제 보정(https_server.py 주석 참고).
    with open(http_bat, "w", encoding="utf-8") as f:
        f.write(
            "@echo off\r\n"
            '"' + python_exe + '" "' + http_server_py + '" 5500 "' + project_root
            + '" > "' + http_log + '" 2>&1\r\n'
        )
    with open(https_bat, "w", encoding="utf-8") as f:
        f.write(
            "@echo off\r\n"
            '"' + python_exe + '" "' + https_server_py + '" 5501 "' + project_root
            + '" > "' + https_log + '" 2>&1\r\n'
        )

    # 백엔드 API(계정 로그인/서버 동기화)도 같은 방식으로 .bat 2개(HTTP 8000 /
    # HTTPS 8001)를 만든다 - start_servers.py(방법 5)가 띄우는 것과 동일한
    # uvicorn 명령이다. venv python을 써야 하므로 python_exe(시스템 파이썬)가
    # 아니라 venv_python을 사용. --ssl-certfile/--ssl-keyfile은 server_dir을
    # cwd로 잡은 뒤 상대경로로 넘긴다(server/certs.py가 그 자리에 만들어둠).
    with open(api_http_bat, "w", encoding="utf-8") as f:
        f.write(
            "@echo off\r\n"
            'cd /d "' + server_dir + '"\r\n'
            '"' + venv_python + '" -m uvicorn app.main:app --host 0.0.0.0 --port 8000'
            + ' > "' + api_http_log + '" 2>&1\r\n'
        )
    with open(api_https_bat, "w", encoding="utf-8") as f:
        f.write(
            "@echo off\r\n"
            'cd /d "' + server_dir + '"\r\n'
            '"' + venv_python + '" -m uvicorn app.main:app --host 0.0.0.0 --port 8001'
            + ' --ssl-certfile cert.pem --ssl-keyfile key.pem'
            + ' > "' + api_https_log + '" 2>&1\r\n'
        )

    # WScript.Shell로 .bat 4개를 각각 창 없이(0) 실행하고 기다리지 않는다(False)
    # - 그래야 이 vbs 실행 자체가 바로 끝나고, 서버 4개는 백그라운드에 남는다.
    # 삼중따옴표(""")는 VBS 문자열 안에 리터럴 큰따옴표 하나를 넣는 문법
    # (""가 리터럴 " 하나로 치환됨) - 경로를 감싼 채로 전달하기 위함.
    vbs_content = (
        'Set WshShell = CreateObject("WScript.Shell")\r\n'
        'WshShell.Run """' + http_bat + '""", 0, False\r\n'
        'WshShell.Run """' + https_bat + '""", 0, False\r\n'
        'WshShell.Run """' + api_http_bat + '""", 0, False\r\n'
        'WshShell.Run """' + api_https_bat + '""", 0, False\r\n'
    )
    with open(vbs_path, "w", encoding="utf-8") as f:
        f.write(vbs_content)

    task_name = "WorkMateBoardServer"
    subprocess.run(["schtasks", "/Delete", "/TN", task_name, "/F"], capture_output=True)
    result = subprocess.run(
        [
            "schtasks", "/Create", "/TN", task_name,
            "/TR", 'wscript.exe "' + vbs_path + '"',
            "/SC", "ONLOGON", "/RL", "LIMITED", "/F",
        ],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        print("⚠ 로그온 시 자동 실행 등록 실패 (관리자 권한 문제일 수 있습니다):")
        print(result.stderr.strip())
    else:
        print("✓ 로그온 시 자동 실행 등록 완료")

    # 지금 바로 실행 (다음 로그온까지 기다리지 않도록)
    subprocess.Popen(["wscript.exe", vbs_path])

    print("==========================================")
    print(" 설치 완료 - 서버 4개(정적파일 2개 + 백엔드 API 2개)가")
    print(" 항상 백그라운드에서 실행됩니다")
    print("==========================================")
    print(" 이 PC:      http://127.0.0.1:5500/server.html")
    print(" 다른 기기:  https://" + ip + ":5501/server.html   (같은 Wi-Fi 필요)")
    print(" (백엔드 API는 8000/8001 포트에서 함께 떠 있고, server.html이 내부적으로 호출합니다)")
    print("")
    print(" 이제부터 로그인할 때마다 서버가 자동으로 켜집니다.")
    print(" (⚠ 재부팅해도 다시 켜지지만, Mac의 launchd와 달리 죽었을 때 자동")
    print("  재시작까지는 안 됩니다 - 이상하면 이 설치 파일을 다시 실행하세요.)")
    print(" 끄고 싶으면 uninstall-windows.bat 를 실행하세요.")
    print(" ⚠ 이 컴퓨터가 연결된 모든 Wi-Fi(카페 등 포함)에서 항상 접속 가능한")
    print("   상태가 됩니다.")
    print("==========================================")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as e:
        print(f"\n⚠ 설치 중 오류가 발생했습니다: {e}")
        print("  (인터넷 연결 상태를 확인하거나, 이 창의 위쪽 로그를 확인해주세요)")
