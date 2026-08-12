/* ======================================================================
 * 04b-crypto-lock.js
 * 암호화 저수준 유틸 + 세션 유지(FR-09/11/12). 성명/주소/전화번호/계좌번호 등
 * 민감정보가 자유 텍스트로 섞여 들어올 수 있는 실제 업무 데이터
 * (ENCRYPTED_COLLECTION_KEYS, 00-config.js)를 AES-256-GCM으로 암호화한다.
 *
 * 2026-08-09: 이 브라우저 로컬 전용 비밀번호 잠금(등록/해제 화면, 최초설정/
 * 변경/해제, 90일 만료 재설정 등)은 계정 시스템(js/04c~e)이 완전히
 * 대체했다 - 그 UI/흐름 함수들은 여기서 삭제됐다. 이 파일에 남은 건 계정
 * 시스템도 그대로 재사용하는 저수준 조각뿐이다:
 *   - PBKDF2 키 유도, AES-GCM 암복호화(js/04c-account-crypto.js가 DEK
 *     wrap/unwrap에 재사용)
 *   - encryptString/decryptString(모든 saveX/loadX가 encryptionKey 기준으로
 *     호출 - 이제 그 키는 로컬 비밀번호 유도 키가 아니라 로그인 시 복원되는
 *     DEK다)
 *   - 30분 세션 유지/유휴 자동 재잠금(persistSessionKey 등, FR-09/11/12) -
 *     js/04e-account-screens.js의 completeLogin()이 로그인 직후 그대로 호출한다
 *   - validatePasswordPolicy(FR-01) - 계정 회원가입/비밀번호 재설정 화면이 재사용
 *
 * 설계 요지(세션 유지 관련, 계정 시스템에도 그대로 적용됨):
 *  - 잠금 해제(로그인) 성공 시 DEK를 sessionStorage(탭 종료 시 브라우저가
 *    자동으로 비움)에 30분 한도로 임시 보관한다 - 그 30분·같은 탭 안에서는
 *    F5/재접속해도 다시 묻지 않는다. 이 30분 동안은 F12로 그 키를 그대로
 *    꺼내볼 수 있다는 한계는 그대로 남으며, "영구 자동로그인"은 로그인
 *    자체를 무력화하므로 의도적으로 채택하지 않았다(docs/01-plan/features/
 *    security-hardening.plan.md Out of Scope 참고). 탭 종료·30분 경과·수동
 *    잠금 중 하나만 발생해도 다음 접근 시 반드시 비밀번호를 다시 요구한다.
 *  - "로컬 파일 연결" 동기화(js/04-storage.js saveAllDataToLocalFile)는
 *    Power Automate 같은 외부 자동화 도구가 직접 읽고 쓸 수 있어야 해서
 *    의도적으로 암호화 대상에서 제외한다(2026-08-04 사용자 확인).
 * ====================================================================== */

  // ── base64 <-> Uint8Array ────────────────────────────────────────────
  function bytesToBase64(bytes) {
    let binary = '';
    bytes.forEach(b => { binary += String.fromCharCode(b); });
    return btoa(binary);
  }
  function base64ToBytes(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  // ── 키 유도 (PBKDF2) ─────────────────────────────────────────────────
  async function deriveKeyFromPassword(password, saltB64, extractable) {
    const enc = new TextEncoder();
    const salt = base64ToBytes(saltB64);
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: ENCRYPTION_PBKDF2_ITERATIONS, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      !!extractable,
      ['encrypt', 'decrypt']
    );
  }

  // ── 저수준 암복호화 (명시적으로 넘긴 키 사용) ───────────────────────
  async function encryptWithKey(key, plainText) {
    const enc = new TextEncoder();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plainText));
    // "ENC1:" 접두어로 암호문임을 표시 - 잠금 해제 전 평문 파싱을 시도하지
    // 않도록(decryptString이 이 접두어로 판별) + 이전 버전(비암호화) 데이터와
    // 자연스럽게 구분되어 하위 호환이 유지된다.
    return 'ENC1:' + bytesToBase64(iv) + ':' + bytesToBase64(new Uint8Array(cipherBuf));
  }

  async function decryptWithKey(key, stored) {
    const [, ivB64, cipherB64] = stored.split(':');
    const iv = base64ToBytes(ivB64);
    const cipherBytes = base64ToBytes(cipherB64);
    // AES-GCM은 인증 암호화라 키가 틀리면(=비밀번호 오류) 여기서 예외가
    // 던져진다 - 별도의 "비밀번호 확인" 로직 없이 복호화 성공 여부 자체가
    // 검증이 된다.
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return new TextDecoder().decode(plainBuf);
  }

  // ── 세션 키(encryptionKey) 기준 고수준 헬퍼 - 컬렉션 load/save가 사용 ──
  async function encryptString(plainText) {
    if (!encryptionEnabled) return plainText; // 계정 없는 상태 - 기존과 동일하게 평문
    if (!encryptionKey) throw new Error('LOCKED');
    return encryptWithKey(encryptionKey, plainText);
  }

  async function decryptString(stored) {
    if (stored === null || stored === undefined) return stored;
    if (!stored.startsWith('ENC1:')) return stored; // 암호화 이전 평문 데이터와 호환(마이그레이션 불필요)
    if (!encryptionKey) throw new Error('LOCKED');
    return decryptWithKey(encryptionKey, stored);
  }

  // ── 비밀번호 정책 (FR-01) ────────────────────────────────────────────
  // 10자 이상 + 첫 글자 대문자 + 숫자 1개 이상 + 특수문자 1개 이상. 통과하면
  // null, 실패하면 사용자에게 보여줄 이유 문자열을 반환한다.
  // js/04e-account-screens.js의 회원가입/비밀번호 재설정 화면이 재사용하고,
  // server/app/models.py에 서버측으로도 동일한 규칙이 있다(클라이언트 검증만
  // 있으면 curl 등으로 API를 직접 불러 우회할 수 있었음, 2026-08-10 재점검).
  function validatePasswordPolicy(pw) {
    if (!pw || pw.length < PASSWORD_MIN_LENGTH) return `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다.`;
    if (!/^[A-Z]/.test(pw)) return '첫 글자는 영문 대문자여야 합니다.';
    if (!/[0-9]/.test(pw)) return '숫자를 1개 이상 포함해야 합니다.';
    if (!/[^A-Za-z0-9]/.test(pw)) return '특수문자를 1개 이상 포함해야 합니다.';
    return null;
  }

  // ── 실패 잠금 상태 영속화(FR-03, 2026-08-10) ────────────────────────
  // failedUnlockAttempts/lockoutUntilTs(01-state.js)는 메모리 변수라 F5
  // 새로고침 한 번이면 초기화됐다 - 서버 rate-limit이 없는 로컬 모드에서는
  // 사실상 유일한 방어선이라 sessionStorage에도 같이 남겨 새로고침엔
  // 살아남게 한다(탭을 완전히 닫으면 그때는 비워짐 - 원래도 "실질적 방어"가
  // 아니라 UI 지연일 뿐이므로 그 이상의 영속성은 과함). 로그인 실패 처리부
  // 3곳(04e-account-screens.js, 04m-local-mode-screens.js 2곳)이 공유한다.
  function registerFailedUnlockAttempt() {
    failedUnlockAttempts++;
    if (failedUnlockAttempts >= MAX_FAILED_UNLOCK_ATTEMPTS) {
      lockoutUntilTs = Date.now() + FAILED_ATTEMPT_LOCKOUT_MS;
      failedUnlockAttempts = 0;
    }
    persistLockoutState();
  }
  function clearFailedUnlockAttempts() {
    failedUnlockAttempts = 0;
    persistLockoutState();
  }
  function persistLockoutState() {
    try {
      sessionStorage.setItem(LOCKOUT_STATE_STORAGE_KEY, JSON.stringify({ failedUnlockAttempts, lockoutUntilTs }));
    } catch (e) { /* 세션 유지와 동일하게 편의 기능일 뿐이라 실패해도 무시 */ }
  }
  // initData()가 시작할 때 1회 호출해 새로고침 이전의 잠금 상태를 복원한다.
  function restoreLockoutState() {
    try {
      const raw = sessionStorage.getItem(LOCKOUT_STATE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      failedUnlockAttempts = parsed.failedUnlockAttempts || 0;
      lockoutUntilTs = parsed.lockoutUntilTs || 0;
    } catch (e) { /* 무시 - 기본값(0)으로 시작 */ }
  }

  // ── 세션 유지 (FR-11/12) ─────────────────────────────────────────────
  // sessionStorage는 localStorage와 달리 탭을 닫으면 브라우저가 자동으로
  // 비운다 - 그래서 "같은 탭 + 30분 이내"라는 한정된 창에서만 재입력을
  // 생략시키는 용도로 쓴다(영구 저장소에 두면 안 됨).
  async function persistSessionKey() {
    if (!encryptionKey) return;
    try {
      const raw = await crypto.subtle.exportKey('raw', encryptionKey);
      sessionStorage.setItem(SESSION_KEY_STORAGE_KEY, bytesToBase64(new Uint8Array(raw)));
      bumpSessionExpiry();
    } catch (e) {
      // 세션 유지는 편의 기능일 뿐이라 사용자에게는 알리지 않고 잠금 해제 자체는
      // 그대로 유효하게 두지만, 콘솔에는 남겨서 회귀(예: 키가 extractable하지
      // 않게 바뀌는 등)가 조용히 묻히지 않도록 한다.
      console.error('세션 유지용 키 저장 실패(잠금 해제 자체는 정상):', e);
    }
  }
  function bumpSessionExpiry() {
    sessionStorage.setItem(SESSION_EXPIRES_AT_KEY, String(Date.now() + IDLE_LOCK_TIMEOUT_MS));
  }
  function clearSessionKey() {
    sessionStorage.removeItem(SESSION_KEY_STORAGE_KEY);
    sessionStorage.removeItem(SESSION_EXPIRES_AT_KEY);
  }

  // 페이지 로드 시(js/04-storage.js initData) 호출 - 세션 스토리지에 유효한
  // 파생 키가 남아있으면 비밀번호 재입력 없이 그 키로 바로 잠금을 푼다.
  async function tryResumeSessionFromStorage() {
    if (!encryptionEnabled) return false;
    try {
      const raw = sessionStorage.getItem(SESSION_KEY_STORAGE_KEY);
      const expiresAt = Number(sessionStorage.getItem(SESSION_EXPIRES_AT_KEY) || 0);
      if (!raw || Date.now() >= expiresAt) { clearSessionKey(); return false; }
      encryptionKey = await crypto.subtle.importKey('raw', base64ToBytes(raw), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
      encryptionLocked = false;
      bumpSessionExpiry(); // 재개도 활동으로 간주해 30분을 다시 채운다
      startIdleLockTimer();
      return true;
    } catch (e) {
      clearSessionKey();
      return false;
    }
  }

  // ── 30분 무조작 자동 잠금 (FR-09) ────────────────────────────────────
  function startIdleLockTimer() {
    clearTimeout(idleLockTimerId);
    idleLockTimerId = setTimeout(forceRelock, IDLE_LOCK_TIMEOUT_MS);
  }
  function forceRelock() {
    if (!encryptionEnabled || encryptionLocked) return;
    clearSensitiveCollections(); // lock-memory-clear(2026-08-04) - 04-storage.js 정의, 전역 스코프 공유
    encryptionKey = null;
    encryptionLocked = true;
    clearSessionKey();
    render(); // 09-render-core.js render() - encryptionLocked를 보고 재인증 화면을 그린다(js/04e-account-screens.js)
  }
  // 클릭/키입력이 있을 때마다 세션 만료 시각을 늦추고 타이머를 재시작한다.
  // mousemove처럼 지나치게 잦은 이벤트는 일부러 빼서(클릭/키입력만) 별도
  // throttle 없이도 부담이 적다.
  function notifySessionActivity() {
    if (!encryptionEnabled || encryptionLocked || !encryptionKey) return;
    bumpSessionExpiry();
    startIdleLockTimer();
  }
  document.addEventListener('click', notifySessionActivity);
  document.addEventListener('keydown', notifySessionActivity);

  // ── 잠금 화면 공용 히어로(다크 네이비 배경 + 레드 액센트 + 서버랙 슬랫 +
  // LED 점멸 + 워터마크 자물쇠 + 우하단 로고) ──────────────────────────
  // Design Ref: lock-screen-sejong-mockup-redesign(2026-08-08). js/04e-account-screens.js의
  // 로그인/가입/비번찾기/재인증 화면이 전부 이 히어로를 공유한다.
  function renderLockHeroMarkup() {
    const leds = [
      { top: '18%', left: '8%' }, { top: '32%', left: '14%', blue: true },
      { top: '58%', left: '6%' }, { top: '74%', left: '18%' },
      { top: '22%', left: '92%', blue: true }, { top: '46%', left: '86%' },
      { top: '68%', left: '94%' }, { top: '85%', left: '80%', blue: true },
      { top: '12%', left: '50%' }, { top: '90%', left: '40%', blue: true }
    ].map((l, i) => `<div class="led${l.blue ? ' blue' : ''}" style="top:${l.top};left:${l.left};animation-delay:${(i * 0.35).toFixed(2)}s"></div>`).join('');

    return `
      <div class="hero-bg">
        <div class="rack-slats"></div>
        <div class="hero-accent-bar"></div>
        <div class="hero-watermark-lock">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1"/>
            <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="currentColor" stroke-width="1" stroke-linecap="round"/>
          </svg>
        </div>
        <div class="hero-bracket bracket-1"></div>
        <div class="hero-bracket bracket-2"></div>
        <div class="hero-bracket bracket-3"></div>
        ${leds}
        <div class="hero-vignette"></div>
      </div>
    `;
  }
