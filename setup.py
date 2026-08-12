"""
WorkMate Board 초기 설정 스크립트 - Python은 미리 설치돼 있어야 하고(수동
설치, https://www.python.org/downloads/ 에서 "Add python.exe to PATH" 체크),
그 외 웹앱 실행에 필요한 모든 것(백엔드 venv 생성 + 패키지 설치)은 이 스크립트
하나로 자동 처리한 뒤 바로 서버까지 실행한다.

서버 종료는 이 스크립트가 아니라 별도의 stop_servers.py를 쓴다(설정/시작과
종료를 한 스크립트에 같이 두지 않기로 함 - 종료는 설치와 무관하게 언제든
독립적으로 실행할 수 있어야 하므로).

사용법(프로젝트 최상위 폴더에서): python setup.py
"""
import os
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
SERVER_DIR = PROJECT_ROOT / "server"
VENV_DIR = SERVER_DIR / ".venv"
VENV_PYTHON = VENV_DIR / "Scripts" / "python.exe"
REQUIREMENTS = SERVER_DIR / "requirements.txt"


def run(args, cwd=None):
    print(f"  $ {' '.join(str(a) for a in args)}")
    subprocess.run(args, cwd=str(cwd) if cwd else None, check=True)


def main():
    print("[1/3] 백엔드 가상환경(venv) 준비...")
    if VENV_PYTHON.exists():
        print("  이미 있음 - 건너뜀")
    else:
        run([sys.executable, "-m", "venv", str(VENV_DIR)])

    print("[2/3] 백엔드 패키지 설치 (fastapi/uvicorn/pydantic/bcrypt/python-jose/python-dotenv 등)...")
    run([str(VENV_PYTHON), "-m", "pip", "install", "-q", "-r", str(REQUIREMENTS)])

    print("[3/3] 서버 실행...")
    # start_servers.py를 함수로 그대로 재사용한다(인증서 생성, 서버 4개 기동,
    # 접속 주소 안내/파일 저장까지 전부 그 안에 이미 있음 - 여기서 새로 만들면
    # 두 스크립트가 따로 놀다가 한쪽만 고쳐지는 위험이 생긴다). __main__ 가드
    # 밖에서 함수로 호출하는 거라 start_servers.py 자신의 Enter-대기는 실행되지
    # 않고, 이 스크립트 전체가 끝날 때 아래에서 한 번만 대기한다.
    sys.path.insert(0, str(PROJECT_ROOT))
    import start_servers

    start_servers.main()


def _pause_before_exit():
    if os.name == "nt":
        try:
            input("\n계속하려면 Enter 키를 누르세요...")
        except EOFError:
            pass


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as e:
        print(f"\n⚠ 설정 중 오류가 발생했습니다: {e}")
    finally:
        _pause_before_exit()
