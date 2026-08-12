/* ======================================================================
 * 04d-account-api.js
 * WorkMate Board 백엔드(server/, docs/backend-schema.md) 호출 클라이언트.
 * DEK/KEK 자체는 절대 여기서 다루지 않는다 - 이 파일은 이미 포장된(wrapped)
 * 문자열을 그대로 주고받을 뿐이고, 실제 열고 닫는 건 04c-account-crypto.js가 한다.
 * ====================================================================== */

  // location.hostname을 그대로 재사용 - PC에서는 127.0.0.1, 모바일에서
  // etc/dev-server로 LAN IP에 접속했을 때는 그 IP가 자동으로 API 주소가 된다
  // (서버가 --host 0.0.0.0으로 떠 있어야 함). 2026-08-09부터 API 서버도 정적
  // 파일 서버(5500 HTTP / 5501 HTTPS)와 동일한 패턴으로 HTTP(8000)/HTTPS(8001)
  // 를 함께 제공한다(server/certs.py) - 페이지 자체가 열린 프로토콜을 그대로
  // 따라가면 mixed-content 차단 없이 자동으로 맞는 쪽에 붙는다(로그인 비밀번호·
  // 토큰이 LAN에서 평문으로 오가지 않도록, docs/security-review-account-system-2026-08-09.md
  // Medium-3 대응).
  const ACCOUNT_API_BASE_URL = location.protocol === 'https:'
    ? `https://${location.hostname}:8001`
    : `http://${location.hostname}:8000`;

  async function accountApiFetch(path, options = {}) {
    // file://로 직접 연 경우 location.hostname이 빈 문자열이라
    // ACCOUNT_API_BASE_URL이 "http://:8000" 같은 파싱 불가능한 주소가 되고,
    // fetch()가 그 원인을 알 수 없는 "Failed to parse URL" TypeError로만
    // 던진다(SETUP.md C·D단계 대상 증상 - "가입하고 시작하기" 등 서버 API를
    // 부르는 모든 화면에서 반복 발생할 수 있어, 매번 개별 화면에서 잡기보다
    // 이 공용 호출부 한 곳에서 원인이 분명한 안내로 바꿔 차단한다).
    if (!location.hostname) {
      throw new Error('이 파일을 더블클릭(file://)해서 열면 서버 실행 모드를 쓸 수 없습니다. SETUP.md 안내대로 정적 파일 서버를 통해 http://127.0.0.1:5500/server.html 주소로 접속해주세요.');
    }
    const res = await fetch(ACCOUNT_API_BASE_URL + path, {
      ...options,
      // 탭이 hidden된 직후 바로 닫혀도(모바일 스와이프 종료 등) 요청이 중단되지
      // 않도록 - js/04-storage.js flushPendingSyncs()가 visibilitychange(hidden)
      // 시점에 대기 중이던 동기화를 흘려보내는데, keepalive 없이는 그 요청이
      // 탭 종료와 함께 끊겨 마지막 800ms 디바운스 구간의 변경이 유실될 수
      // 있었다(2026-08-10 안정성 재점검). 요청 본문이 작아(리소스 1건) keepalive의
      // body 크기 제한(브라우저별로 다르지만 대략 64KB)에 걸릴 일은 없다.
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      let detail = `요청 실패 (HTTP ${res.status})`;
      try { detail = (await res.json()).detail || detail; } catch (e) { /* 본문이 JSON이 아닐 수 있음 */ }
      // 401(토큰 없음/무효/만료/비밀번호 변경으로 무효화)이면 재로그인 화면으로
      // 즉시 보낸다(js/04e-account-screens.js) - 그 외 상태코드는 호출부가
      // 알아서 처리(대부분 sync 함수는 조용히 재시도만 함).
      if (res.status === 401 && typeof handleUnauthorizedResponse === 'function') handleUnauthorizedResponse();
      throw new Error(detail);
    }
    if (res.status === 204) return null;
    return res.json();
  }

  function apiSignup(body) {
    return accountApiFetch('/auth/signup', { method: 'POST', body: JSON.stringify(body) });
  }
  function apiLogin(email, password) {
    return accountApiFetch('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  }
  function apiMe() {
    return accountApiFetch('/auth/me');
  }
  function apiGetSecurityQuestion(email) {
    return accountApiFetch('/auth/security-question', { method: 'POST', body: JSON.stringify({ email }) });
  }
  function apiPasswordResetVerify(email, securityAnswer) {
    return accountApiFetch('/auth/password-reset/verify', {
      method: 'POST',
      body: JSON.stringify({ email, security_answer: securityAnswer }),
    });
  }
  function apiPasswordResetConfirm(body) {
    return accountApiFetch('/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify(body) });
  }

  // ── tasks 동기화 ─────────────────────────────────────────────────────
  function apiListTasks() {
    return accountApiFetch('/sync/tasks');
  }
  function apiUpsertTask(taskPayload) {
    return accountApiFetch(`/sync/tasks/${encodeURIComponent(taskPayload.id)}`, {
      method: 'PUT',
      body: JSON.stringify(taskPayload),
    });
  }
  function apiDeleteTask(taskId) {
    return accountApiFetch(`/sync/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
  }

  // ── user_settings/completion_log 동기화 ─────────────────────────────
  function apiGetUserSettings() {
    return accountApiFetch('/sync/user-settings');
  }
  function apiPutUserSettings(body) {
    return accountApiFetch('/sync/user-settings', { method: 'PUT', body: JSON.stringify(body) });
  }
  function apiListCompletionLog() {
    return accountApiFetch('/sync/completion-log');
  }
  function apiUpsertCompletionLogEntry(entryId, body) {
    return accountApiFetch(`/sync/completion-log/${encodeURIComponent(entryId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }
