"""
WorkMate Board 서버 강제 종료 스크립트 - start_servers.py가 남긴
.server_pids.json을 읽어 해당 PID들을 taskkill로 강제 종료한다(본인이 띄운
프로세스라 관리자 권한 불필요). PID 파일이 없거나 오래된 경우(예: 다른 방법으로
띄웠거나, 이전 실행 기록이 남은 경우)를 대비해 포트(5500/5501/8000/8001)를
직접 점유 중인 프로세스도 추가로 찾아 종료하는 폴백을 둔다.

사용법(프로젝트 최상위 폴더에서): python stop_servers.py
"""
import json
import os
import subprocess
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
PID_FILE = PROJECT_ROOT / ".server_pids.json"
PORTS = [5500, 5501, 8000, 8001]


def kill_pid(pid, label):
    result = subprocess.run(
        ["taskkill", "/PID", str(pid), "/F", "/T"],
        capture_output=True,
        text=True,
    )
    if result.returncode == 0:
        print(f"  [{label}] PID {pid} 종료됨")
    else:
        print(f"  [{label}] PID {pid} 종료 실패(이미 꺼져있을 수 있음): {result.stderr.strip()}")


def kill_by_port(port):
    # netstat -ano로 해당 포트를 LISTEN 중인 프로세스의 PID를 찾아 종료한다.
    result = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True)
    killed = set()
    for line in result.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 5 and parts[0] == "TCP" and parts[1].endswith(f":{port}") and parts[3] == "LISTENING":
            pid = parts[4]
            if pid.isdigit() and pid not in killed:
                kill_pid(pid, f"포트 {port}")
                killed.add(pid)


def main():
    if PID_FILE.exists():
        try:
            pids = json.loads(PID_FILE.read_text(encoding="utf-8"))
            for label, pid in pids.items():
                kill_pid(pid, label)
        except Exception as e:
            print(f"PID 파일 읽기 실패({e}) - 포트 기준으로 종료를 시도합니다.")
        PID_FILE.unlink(missing_ok=True)
    else:
        print("PID 파일이 없습니다 - 포트 기준으로 종료를 시도합니다.")

    print("포트 점유 확인 중(혹시 남은 프로세스 정리)...")
    for port in PORTS:
        kill_by_port(port)

    print("완료.")


def _pause_before_exit():
    # start_servers.py와 동일한 이유 - 더블클릭 실행 시 에러 메시지를 읽기도
    # 전에 cmd 창이 닫히는 걸 막는다.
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
