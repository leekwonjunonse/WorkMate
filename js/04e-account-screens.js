/* ======================================================================
 * 04e-account-screens.js
 * 계정 로그인/회원가입/비밀번호 찾기 화면 + tasks 동기화(P1, backlog.md).
 * 기존 04b-crypto-lock.js의 로컬 전용 잠금 화면(renderLockScreenHtml/
 * renderPasswordRegistrationHtml)을 대체한다 - render()(09-render-core.js)의
 * 게이트 조건(needsInitialPasswordSetup/encryptionLocked)은 그대로 두고
 * 어떤 화면을 그리는지만 여기서 새로 정의한다.
 * ====================================================================== */

  // ── 세션 캐시 로드(비밀번호 불필요) ──────────────────────────────────
  // initData()가 loadEncryptionSettings() 대신 이 함수를 호출한다.
  //
  // 2026-08-10(안정성/보안 재점검): accessToken(JWT)은 더 이상 safeStorage(IndexedDB -
  // 브라우저를 완전히 꺼도 남는 영구 저장소)가 아니라 sessionStorage(탭/브라우저를
  // 닫으면 자동으로 비워짐)에 둔다. XSS로 스토리지를 통째로 읽혀도 토큰이 그 순간의
  // 세션에서만 유효하게 해 탈취 피해기간을 최대 14일에서 "지금 열려있는 세션"으로
  // 줄인다(OWASP 권장 사항). accountEmail/encryptionSalt는 그대로 safeStorage에
  // 남겨(둘 다 비밀번호 없이는 쓸모없는 값 - 로그인 폼 이메일 자동완성 편의 유지).
  // 이 때문에 hasAccount 판정에서 accessToken을 뺐다 - 브라우저 재시작 직후에는
  // accessToken이 비어있어도 "이 브라우저에 계정이 있었다"는 사실 자체는 알아야
  // encryptionLocked(재인증 화면)로 보내지, needsInitialPasswordSetup(가입 화면)으로
  // 잘못 보내지 않는다. 토큰이 없을 때의 실제 재인증(서버에 새 토큰 요청)은
  // bindReauthEvents()의 submit이 accessToken 유무로 분기해서 처리한다.
  async function loadAccountSession() {
    try {
      accountEmail = (await safeStorage.get(ACCOUNT_EMAIL_KEY)) || '';
      accessToken = sessionStorage.getItem(ACCOUNT_ACCESS_TOKEN_KEY) || '';
      encryptionSalt = (await safeStorage.get(ACCOUNT_KEK_PASSWORD_SALT_KEY)) || '';
      const hasAccount = !!(accountEmail && encryptionSalt);
      encryptionEnabled = hasAccount;
      needsInitialPasswordSetup = !hasAccount;
      encryptionLocked = hasAccount; // 이번 세션에 DEK를 아직 못 구했으므로 일단 잠김 상태로 시작
    } catch (e) {
      accountEmail = ''; accessToken = ''; encryptionSalt = '';
      encryptionEnabled = false;
      needsInitialPasswordSetup = true;
      encryptionLocked = false;
    }
  }

  async function cacheAccountSession(email, token, kekPasswordSalt, wrappedDekPassword) {
    accountEmail = email;
    accessToken = token;
    encryptionSalt = kekPasswordSalt;
    await safeStorage.set(ACCOUNT_EMAIL_KEY, email);
    sessionStorage.setItem(ACCOUNT_ACCESS_TOKEN_KEY, token);
    await safeStorage.set(ACCOUNT_KEK_PASSWORD_SALT_KEY, kekPasswordSalt);
    await safeStorage.set(ACCOUNT_WRAPPED_DEK_PASSWORD_KEY, wrappedDekPassword);
  }

  // 로그인/가입/재인증 셋 다 마지막에 거치는 공통 마무리 - DEK 확보 후 앱을 연다.
  async function completeLogin(dek) {
    // 예전 로컬 잠금 데이터를 이미 복호화해서 메모리에 들고 있다면(js/04k-migrate-legacy-lock.js)
    // 일반 로그인 마무리 대신 마이그레이션 마무리로 넘긴다 - 그 데이터를
    // 서버로 올리고 로컬도 새 DEK로 재저장해야 한다(dataReady=true로 그냥
    // 넘어가면 예전 평문 메모리는 있지만 서버/새 키로는 저장되지 않은 채
    // 방치된다).
    if (legacyMigrationPending) return completeLegacyMigration(dek);

    encryptionKey = dek;
    encryptionEnabled = true;
    encryptionLocked = false;
    needsInitialPasswordSetup = false;
    accountGateMode = 'login';

    await persistSessionKey(); // FR-11 재사용 - 30분 세션 유지(04b-crypto-lock.js)
    startIdleLockTimer();      // FR-09 재사용

    dataReady = false;
    render();
    await loadSensitiveCollectionsAndFinish();
    try {
      // 2026-08-09 P2: tasks와 완전히 동일한 push→pull 패턴을 나머지 4개
      // 리소스에도 그대로 적용(js/04f~i-sync-*.js, 각자 독립적으로 구현됨).
      await Promise.all([
        syncTasksToServer(), syncRequestsToServer(), syncClaimsToServer(),
        syncAdhocTasksToServer(), syncMonthlyTasksToServer(),
        syncUserSettingsToServer(), syncCompletionLogToServer(),
      ]);
      await Promise.all([
        syncTasksFromServer(), syncRequestsFromServer(), syncClaimsFromServer(),
        syncAdhocTasksFromServer(), syncMonthlyTasksFromServer(),
        syncUserSettingsFromServer(), syncCompletionLogFromServer(),
      ]);
    } catch (e) {
      console.error('동기화 실패(로컬 데이터는 정상):', e);
      showToast('서버 동기화에 실패했습니다 - 로컬 데이터는 그대로 사용 가능합니다.');
    }
  }

  // ── tasks 동기화 ─────────────────────────────────────────────────────
  let lastSyncedTaskIds = new Set();
  // id -> 서버에서 마지막으로 확인한(PUT 응답/GET 결과) 원본 행 - 동시편집
  // 충돌 감지(warnIfSyncOverwroteRemoteChanges, js/04-storage.js)의 비교 기준.
  let lastSyncedTasksSnapshot = new Map();

  function taskToApiPayload(t) {
    return {
      id: t.id, title: t.title, type: t.type || null, priority: t.priority || '보통',
      status: t.status || '대기', source: t.source || null,
      receipt_date: t.receiptDate || null, processed_date: t.processedDate || null,
      due_date: t.dueDate || null, due_time: t.dueTime || null,
      link: t.link || null, file_handle_key: null, // 기기별 로컬 파일 참조라 동기화 제외(docs/backend-schema.md 보류결정)
      notes: t.notes || null, checklist: t.checklist ? JSON.stringify(t.checklist) : null,
      customer_name: t.customerName || null, customer_type: t.customerType || null,
      assignee: t.assignee || null, mail_url: t.mailUrl || null, mail_from: t.mailFrom || null,
      mail_message_id: t.mailMessageId || null, parent_task_id: t.parentTaskId || null,
      completed_at: t.completedAt || null, archived_at: null,
    };
  }
  function apiTaskToLocal(row) {
    return {
      id: row.id, title: row.title, type: row.type || '', priority: row.priority || '보통',
      status: row.status || '대기', source: row.source || undefined,
      receiptDate: row.receipt_date || '', processedDate: row.processed_date || '',
      dueDate: row.due_date || '', dueTime: row.due_time || '',
      link: row.link || '', notes: row.notes || '',
      checklist: row.checklist ? JSON.parse(row.checklist) : [],
      customerName: row.customer_name || '', customerType: row.customer_type || '',
      assignee: row.assignee || '', mailUrl: row.mail_url || '', mailFrom: row.mail_from || '',
      mailMessageId: row.mail_message_id || '', parentTaskId: row.parent_task_id || '',
      completedAt: row.completed_at || '',
    };
  }

  // 마지막 동기화 이후 로컬에서 사라진 id는 서버에서도 삭제 처리(소프트삭제)하고,
  // 지금 남아있는 전체를 업서트한다. 매번 전체를 올리는 건 비효율적이지만
  // (todo: 변경분만 diff), 개인/소규모 사용 규모에서는 충분히 빠르다.
  async function syncTasksToServer() {
    if (!accessToken) return;
    const currentIds = new Set(tasks.map(t => t.id));
    const freshRemoteRows = await apiListTasks().catch(() => null);
    if (freshRemoteRows) warnIfSyncOverwroteRemoteChanges('Work Board', freshRemoteRows, tasks, lastSyncedTasksSnapshot);
    for (const oldId of lastSyncedTaskIds) {
      if (!currentIds.has(oldId)) {
        await apiDeleteTask(oldId).catch(() => {});
        lastSyncedTasksSnapshot.delete(oldId);
      }
    }
    for (const t of tasks) {
      const updatedRow = await apiUpsertTask(taskToApiPayload(t));
      lastSyncedTasksSnapshot.set(t.id, updatedRow);
    }
    lastSyncedTaskIds = currentIds;
  }

  async function syncTasksFromServer() {
    if (!accessToken) return;
    const rows = await apiListTasks();
    tasks = rows.filter(r => !r.deleted_at).map(apiTaskToLocal);
    lastSyncedTaskIds = new Set(tasks.map(t => t.id));
    lastSyncedTasksSnapshot = new Map(rows.map(r => [r.id, r]));
    render();
  }

  // ── 화면: 계정 없음(로그인/가입) ─────────────────────────────────────
  function renderAccountGateHtml() {
    if (accountGateMode === 'recovery-reveal') return renderRecoveryRevealHtml();
    if (accountGateMode === 'forgot') return renderForgotPasswordHtml();

    // 예전 로컬 잠금 데이터를 이미 복호화해서 메모리에 들고 있는 상태(js/04k-migrate-legacy-lock.js)
    // 라면 로그인 탭/비번찾기 링크를 막고 회원가입만 허용한다 - 다른(기존)
    // 계정으로 로그인해버리면 그 계정의 서버 데이터가 이 브라우저의 예전
    // 데이터로 덮어써질 수 있는데(병합 로직 없음), 이 화면은 그런 위험한
    // 조합을 아예 선택하지 못하게 막는다.
    const isSignup = legacyMigrationPending ? true : accountGateMode === 'signup';
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">${APP_NAME} ${isSignup ? '회원가입' : '로그인'}</h2>
              ${legacyMigrationPending ? `
                <p class="lock-screen-desc">예전 데이터를 확인했습니다. 아래에서 새 계정을 만들면 데이터를 그대로 가져옵니다.</p>
              ` : `
                <div class="form-type-toggle" style="margin-bottom:14px;">
                  <button type="button" class="form-type-btn ${!isSignup ? 'active' : ''}" id="gate-tab-login">로그인</button>
                  <button type="button" class="form-type-btn ${isSignup ? 'active' : ''}" id="gate-tab-signup">회원가입</button>
                </div>
              `}
              <label class="lock-password-label" for="gate-email">이메일</label>
              <input type="email" id="gate-email" class="lock-password-input" placeholder="you@example.com" autofocus>
              <label class="lock-password-label" for="gate-password" style="margin-top:8px;">비밀번호</label>
              <input type="password" id="gate-password" class="lock-password-input" placeholder="비밀번호 (8자 이상, 대문자로 시작, 특수문자 포함)">
              ${isSignup ? `
                <input type="password" id="gate-password-confirm" class="lock-password-input" placeholder="비밀번호 확인" style="margin-top:8px;">
                <label class="lock-password-label" for="gate-security-question" style="margin-top:8px;">보안 질문 (비밀번호 찾기용)</label>
                <input type="text" id="gate-security-question" class="lock-password-input" placeholder="예: 첫 반려동물 이름은?">
                <input type="text" id="gate-security-answer" class="lock-password-input" placeholder="답변" style="margin-top:8px;">
                <label class="checkbox-row" style="margin:10px 0;">
                  <input type="checkbox" id="gate-ack">
                  가입 직후 발급되는 복구 코드를 안전한 곳에 저장하겠습니다.
                </label>
              ` : `<p style="text-align:right; margin:6px 0 0;"><a href="#" id="gate-forgot-link" style="font-size:13px;">비밀번호를 잊으셨나요?</a></p>`}
              <div id="gate-error" class="lock-error hidden"></div>
              <button type="button" class="btn-primary lock-unlock-btn" id="gate-submit-btn" style="margin-top:10px;">${isSignup ? '가입하고 시작하기' : '로그인'}</button>
              <p class="warn-text">데이터는 이 계정 비밀번호로 암호화됩니다. 서버는 암호화된 내용을 볼 수 없습니다.</p>
              ${legacyMigrationPending ? `<p style="text-align:center; margin-top:10px;"><a href="#" id="legacy-cancel-link" style="font-size:13px;">취소하고 처음으로</a></p>` : ''}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindAccountGateEvents() {
    if (accountGateMode === 'recovery-reveal') return bindRecoveryRevealEvents();
    if (accountGateMode === 'forgot') return bindForgotPasswordEvents();

    const $ = (sel) => document.querySelector(sel);
    const errEl = $('#gate-error');
    const showError = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };

    // legacyMigrationPending 상태에서는 이 두 탭 자체가 렌더링되지 않는다
    // (renderAccountGateHtml 참고) - 다른 계정으로 로그인하는 경로를 차단.
    const tabLogin = $('#gate-tab-login');
    const tabSignup = $('#gate-tab-signup');
    if (tabLogin) tabLogin.onclick = () => { accountGateMode = 'login'; render(); };
    if (tabSignup) tabSignup.onclick = () => { accountGateMode = 'signup'; render(); };
    const forgotLink = $('#gate-forgot-link');
    if (forgotLink) forgotLink.onclick = (e) => { e.preventDefault(); accountGateMode = 'forgot'; forgotPasswordStep = 1; forgotPasswordQuestionText = null; render(); };
    const legacyCancelLink = $('#legacy-cancel-link');
    if (legacyCancelLink) legacyCancelLink.onclick = (e) => {
      e.preventDefault();
      legacyMigrationPending = false;
      accountGateMode = 'login';
      render();
    };

    const btn = $('#gate-submit-btn');
    btn.onclick = async () => {
      const email = $('#gate-email').value.trim();
      const password = $('#gate-password').value;
      if (!email || !password) { showError('이메일과 비밀번호를 입력해주세요.'); return; }

      btn.disabled = true;
      btn.textContent = '처리 중...';
      errEl.classList.add('hidden');
      try {
        if (accountGateMode === 'signup') {
          const confirmPw = $('#gate-password-confirm').value;
          const policyError = validatePasswordPolicy(password);
          if (policyError) throw new Error(policyError);
          if (password !== confirmPw) throw new Error('비밀번호 확인이 일치하지 않습니다.');
          if (!$('#gate-ack').checked) throw new Error('복구 코드 저장 안내에 동의해주세요.');

          const crypto1 = await setupAccountCrypto(password);
          const dekVerifier = await computeDekVerifier(crypto1.dek);
          const securityQuestion = $('#gate-security-question').value.trim() || null;
          const securityAnswer = $('#gate-security-answer').value.trim() || null;
          const resp = await apiSignup({
            email, password,
            kek_password_salt: crypto1.kekPasswordSalt,
            wrapped_dek_password: crypto1.wrappedDekPassword,
            kek_recovery_salt: crypto1.kekRecoverySalt,
            wrapped_dek_recovery: crypto1.wrappedDekRecovery,
            dek_verifier: dekVerifier,
            security_question: securityQuestion,
            security_answer: securityAnswer,
          });
          await cacheAccountSession(email, resp.access_token, resp.kek_password_salt, resp.wrapped_dek_password);
          pendingRecoveryCode = crypto1.recoveryCode;
          pendingDekAfterSignup = crypto1.dek;
          accountGateMode = 'recovery-reveal';
          render();
          return;
        }

        const resp = await apiLogin(email, password);
        const dek = await unwrapDekWithPassword(password, resp.kek_password_salt, resp.wrapped_dek_password);
        await cacheAccountSession(email, resp.access_token, resp.kek_password_salt, resp.wrapped_dek_password);
        await completeLogin(dek);
      } catch (e) {
        showError(e.message || '요청 처리 중 오류가 발생했습니다.');
        btn.disabled = false;
        btn.textContent = accountGateMode === 'signup' ? '가입하고 시작하기' : '로그인';
      }
    };
  }

  // ── 화면: 가입 직후 복구 코드 1회 노출 ───────────────────────────────
  let pendingRecoveryCode = '';
  let pendingDekAfterSignup = null;

  function renderRecoveryRevealHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">복구 코드를 저장하세요</h2>
              <p class="lock-screen-desc">비밀번호를 잊었을 때 데이터를 복구할 수 있는 유일한 방법입니다. <strong>지금만 표시되며 서버는 이 코드를 모릅니다.</strong></p>
              <div class="file-attach-status" style="display:block; text-align:center; font-family:monospace; font-size:16px; letter-spacing:1px; padding:14px;">${escapeHtml(pendingRecoveryCode)}</div>
              <label class="checkbox-row" style="margin:14px 0;">
                <input type="checkbox" id="recovery-ack">
                안전한 곳(비밀번호 관리자, 종이 등)에 복구 코드를 저장했습니다.
              </label>
              <button type="button" class="btn-primary lock-unlock-btn" id="recovery-continue-btn" disabled>계속하기</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindRecoveryRevealEvents() {
    const ack = document.getElementById('recovery-ack');
    const btn = document.getElementById('recovery-continue-btn');
    ack.onchange = () => { btn.disabled = !ack.checked; };
    btn.onclick = async () => {
      const dek = pendingDekAfterSignup;
      pendingRecoveryCode = '';
      pendingDekAfterSignup = null;
      await completeLogin(dek);
    };
  }

  // ── 화면: 재인증(캐시된 계정은 있으나 이번 세션에 DEK가 없음) ────────
  // 유휴 재잠금(FR-09, 같은 탭 안)이면 accessToken이 아직 sessionStorage에
  // 살아있으므로 서버를 다시 부르지 않고 캐시된 kek_password_salt/
  // wrapped_dek_password를 비밀번호로 여는 것만으로 충분하다. 반면 브라우저를
  // 완전히 껐다 켠 경우(2026-08-10부터 accessToken이 sessionStorage 전용이라
  // 이때 사라짐)엔 화면은 똑같이 "비밀번호만 입력"이지만, bindReauthEvents()의
  // submit이 accessToken 유무를 보고 이 경우엔 서버에 실제로 다시 로그인해
  // 새 토큰을 받아온다(이메일은 이미 아는 값이라 다시 물을 필요 없음).
  function renderReauthHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">${APP_NAME} 잠금</h2>
              <p class="lock-screen-desc">${escapeHtml(accountEmail)}로 로그인되어 있습니다. 계속하려면 비밀번호를 입력하세요.</p>
              <label for="lock-password-input" class="lock-password-label">비밀번호</label>
              <input type="password" id="lock-password-input" class="pw-input" placeholder="비밀번호" autofocus>
              <div id="lock-error" class="lock-error hidden">비밀번호가 올바르지 않습니다.</div>
              <button type="button" class="unlock-btn" id="lock-unlock-btn">잠금 해제</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="reauth-switch-account">다른 계정으로 로그인</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindReauthEvents() {
    const input = document.getElementById('lock-password-input');
    const btn = document.getElementById('lock-unlock-btn');
    const errEl = document.getElementById('lock-error');

    document.getElementById('reauth-switch-account').onclick = async (e) => {
      e.preventDefault();
      await forgetAccountSession();
      accountGateMode = 'login';
      render();
    };

    const submit = async () => {
      const password = input.value;
      if (!password) return;
      if (Date.now() < lockoutUntilTs) {
        const remain = Math.ceil((lockoutUntilTs - Date.now()) / 1000);
        errEl.textContent = `너무 많이 틀렸습니다. ${remain}초 후 다시 시도해주세요.`;
        errEl.classList.remove('hidden');
        return;
      }
      btn.disabled = true;
      btn.textContent = '확인 중...';
      try {
        let dek;
        if (accessToken) {
          // 같은 탭 안 유휴 재잠금 - 토큰이 아직 유효하므로 로컬에서만 DEK를 재확인
          const wrapped = await safeStorage.get(ACCOUNT_WRAPPED_DEK_PASSWORD_KEY);
          dek = await unwrapDekWithPassword(password, encryptionSalt, wrapped);
        } else {
          // 브라우저를 완전히 껐다 켜서 토큰이 사라짐 - 서버에 실제로 재로그인해 새 토큰을 받는다
          const resp = await apiLogin(accountEmail, password);
          dek = await unwrapDekWithPassword(password, resp.kek_password_salt, resp.wrapped_dek_password);
          await cacheAccountSession(accountEmail, resp.access_token, resp.kek_password_salt, resp.wrapped_dek_password);
        }
        clearFailedUnlockAttempts();
        await completeLogin(dek);
      } catch (e) {
        registerFailedUnlockAttempt();
        errEl.textContent = '비밀번호가 올바르지 않습니다.';
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = '잠금 해제';
        input.value = '';
        input.focus();
      }
    };
    btn.onclick = submit;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  }

  // 서버가 401(토큰 없음/무효/만료/다른 곳에서 비밀번호 변경으로 무효화)을
  // 돌려주면 호출된다(js/04d-account-api.js accountApiFetch, 2026-08-10).
  // accountEmail은 남겨서(재로그인 화면이 이메일을 다시 물을 필요 없게)
  // accessToken만 지우고 재인증 화면으로 보낸다 - bindReauthEvents()의
  // submit이 accessToken이 비어있으면 알아서 서버에 실제로 재로그인해
  // kek_password_salt/wrapped_dek_password까지 최신으로 다시 받아온다(비밀번호가
  // 바뀐 경우 캐시된 값이 이미 낡았을 수 있으므로). sync 함수들의
  // .catch(()=>{})가 이 401 자체는 삼키더라도 화면 전환은 여기서 즉시
  // 일어나므로 사용자가 놓치지 않는다.
  function handleUnauthorizedResponse() {
    if (!accessToken) return; // 이미 로그아웃/잠금 상태 - 중복 처리 불필요
    accessToken = '';
    sessionStorage.removeItem(ACCOUNT_ACCESS_TOKEN_KEY);
    encryptionLocked = true;
    encryptionKey = null;
    render();
  }

  async function forgetAccountSession() {
    await safeStorage.delete(ACCOUNT_EMAIL_KEY);
    sessionStorage.removeItem(ACCOUNT_ACCESS_TOKEN_KEY);
    await safeStorage.delete(ACCOUNT_KEK_PASSWORD_SALT_KEY);
    await safeStorage.delete(ACCOUNT_WRAPPED_DEK_PASSWORD_KEY);
    accountEmail = ''; accessToken = ''; encryptionSalt = ''; encryptionKey = null;
    clearSessionKey();
  }

  // ── 화면: 비밀번호 찾기 ──────────────────────────────────────────────
  function renderForgotPasswordHtml() {
    const stepBody = forgotPasswordStep === 1 && forgotPasswordQuestionText === null ? `
      <label class="lock-password-label" for="forgot-email">이메일</label>
      <input type="email" id="forgot-email" class="lock-password-input" placeholder="you@example.com" autofocus>
    ` : forgotPasswordStep === 1 ? `
      <p class="lock-screen-desc">${forgotPasswordQuestionText ? `보안 질문: <strong>${escapeHtml(forgotPasswordQuestionText)}</strong>` : '이 계정엔 등록된 보안 질문이 없습니다 - 관리자에게 문의해주세요.'}</p>
      <label class="lock-password-label" for="forgot-answer">답변</label>
      <input type="text" id="forgot-answer" class="lock-password-input" placeholder="가입 시 등록한 답변" autofocus>
    ` : forgotPasswordStep === 2 ? `
      <p class="lock-screen-desc">가입 시 저장해두신 복구 코드를 입력하세요.</p>
      <input type="text" id="forgot-recovery-code" class="lock-password-input" placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX" autofocus>
    ` : `
      <label class="lock-password-label" for="forgot-new-password">새 비밀번호</label>
      <input type="password" id="forgot-new-password" class="lock-password-input" placeholder="새 비밀번호 (8자 이상, 대문자로 시작, 특수문자 포함)" autofocus>
      <input type="password" id="forgot-new-password-confirm" class="lock-password-input" placeholder="새 비밀번호 확인" style="margin-top:8px;">
    `;

    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">비밀번호 찾기 (${forgotPasswordStep}/3)</h2>
              ${stepBody}
              <div id="forgot-error" class="lock-error hidden"></div>
              <button type="button" class="btn-primary lock-unlock-btn" id="forgot-submit-btn" style="margin-top:10px;">${forgotPasswordStep < 3 ? '다음' : '비밀번호 재설정'}</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="forgot-cancel-link">로그인으로 돌아가기</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindForgotPasswordEvents() {
    const $ = (sel) => document.querySelector(sel);
    const errEl = $('#forgot-error');
    const showError = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };

    $('#forgot-cancel-link').onclick = (e) => {
      e.preventDefault();
      forgotPasswordState = null;
      forgotPasswordQuestionText = null;
      accountGateMode = 'login';
      render();
    };

    const btn = $('#forgot-submit-btn');
    btn.onclick = async () => {
      errEl.classList.add('hidden');
      btn.disabled = true;
      try {
        if (forgotPasswordStep === 1 && forgotPasswordQuestionText === null) {
          const email = $('#forgot-email').value.trim();
          if (!email) throw new Error('이메일을 입력해주세요.');
          const resp = await apiGetSecurityQuestion(email);
          forgotPasswordState = { email };
          forgotPasswordQuestionText = resp.question || ''; // 빈 문자열 = "질문 미등록"(렌더링에서 구분)
          render();
          return;
        }
        if (forgotPasswordStep === 1) {
          const answer = $('#forgot-answer').value;
          if (!answer) throw new Error('답변을 입력해주세요.');
          const resp = await apiPasswordResetVerify(forgotPasswordState.email, answer);
          forgotPasswordState = { ...forgotPasswordState, resetToken: resp.reset_token, kekRecoverySalt: resp.kek_recovery_salt, wrappedDekRecovery: resp.wrapped_dek_recovery };
          forgotPasswordStep = 2;
          render();
          return;
        }
        if (forgotPasswordStep === 2) {
          const code = $('#forgot-recovery-code').value.trim();
          if (!code) throw new Error('복구 코드를 입력해주세요.');
          // 서버를 거치지 않고 여기서 바로 열어봐서(AES-GCM 인증 실패=코드 오류)
          // 다음 단계로 넘어가기 전에 미리 검증한다.
          const dek = await unwrapDekWithRecoveryCode(code, forgotPasswordState.kekRecoverySalt, forgotPasswordState.wrappedDekRecovery);
          forgotPasswordState.dek = dek;
          forgotPasswordStep = 3;
          render();
          return;
        }
        const pw = $('#forgot-new-password').value;
        const confirmPw = $('#forgot-new-password-confirm').value;
        const policyError = validatePasswordPolicy(pw);
        if (policyError) throw new Error(policyError);
        if (pw !== confirmPw) throw new Error('비밀번호 확인이 일치하지 않습니다.');

        const rewrapped = await rewrapDekForNewPassword(forgotPasswordState.dek, pw);
        const dekVerifier = await computeDekVerifier(forgotPasswordState.dek);
        const resp = await apiPasswordResetConfirm({
          reset_token: forgotPasswordState.resetToken,
          new_password: pw,
          kek_password_salt: rewrapped.kekPasswordSalt,
          wrapped_dek_password: rewrapped.wrappedDekPassword,
          dek_verifier: dekVerifier,
        });
        await cacheAccountSession(forgotPasswordState.email, resp.access_token, resp.kek_password_salt, resp.wrapped_dek_password);
        const dek = forgotPasswordState.dek;
        forgotPasswordState = null;
        forgotPasswordStep = 1;
        forgotPasswordQuestionText = null;
        accountGateMode = 'login';
        await completeLogin(dek);
      } catch (e) {
        showError(e.message || '처리 중 오류가 발생했습니다.');
        btn.disabled = false;
      }
    };
  }
