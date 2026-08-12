/* ======================================================================
 * 04k-migrate-legacy-lock.js
 * 계정 시스템(js/04c~e) 도입 이전(2026-08-09 이전)에 이 브라우저에서 로컬
 * 전용 비밀번호 잠금을 쓰던 사용자의 데이터를 새 계정 체계로 옮긴다
 * (backlog.md 잔여 항목 5번).
 *
 * 예전 잠금 키 3~4개(ENCRYPTION_ENABLED_KEY 등)는 "정리/다듬기" 단계에서
 * 00-config.js 상수 자체를 지웠다 - 여기서만 쓰는 값이라 이 파일 안에
 * 리터럴로 다시 선언한다(전역에 다시 노출시키지 않기 위해). 실제 데이터가
 * 저장된 키(TASKS_KEY 등)는 그대로라 손댈 필요가 없다 - 예전 암호문의
 * 포맷(encryptWithKey의 'ENC1:iv:cipher')도 지금 계정 시스템의 DEK 암복호화와
 * 완전히 동일해서(js/04b-crypto-lock.js), 다른 건 "어떤 키로 여는가"뿐이다.
 * ====================================================================== */

  const LEGACY_ENCRYPTION_ENABLED_KEY = 'billing-board-encryption-enabled-v1';
  const LEGACY_ENCRYPTION_SALT_KEY = 'billing-board-encryption-salt-v1';
  const LEGACY_ENCRYPTION_VERIFIER_KEY = 'billing-board-encryption-verifier-v1';
  const LEGACY_ENCRYPTION_VERIFIER_PLAINTEXT = 'workmate-encryption-verified';
  const LEGACY_ENCRYPTION_PASSWORD_SET_AT_KEY = 'billing-board-encryption-password-set-at-v1';
  // "이 데이터는 무시하고 새로 시작"을 선택했을 때 - 예전 데이터 자체는
  // 지우지 않고(나중에 다시 시도할 수 있게) 이 화면만 다시 뜨지 않게 한다.
  const LEGACY_MIGRATION_SKIPPED_KEY = 'billing-board-legacy-migration-skipped-v1';

  // js/04-storage.js initData()가 계정 캐시 로드 직후 호출한다.
  async function detectLegacyLock() {
    try {
      const enabled = await safeStorage.get(LEGACY_ENCRYPTION_ENABLED_KEY);
      const skipped = await safeStorage.get(LEGACY_MIGRATION_SKIPPED_KEY);
      legacyLockDetected = enabled === '1' && skipped !== '1';
    } catch (e) {
      legacyLockDetected = false;
    }
  }

  // 예전 컬렉션들은 지금과 저장 키가 동일하고 형식도 동일(decryptString이
  // encryptionKey/encryptionEnabled 전역만 보고 판단)하므로, 잠깐 그 전역을
  // 예전 키로 바꿔치기해서 기존 load*() 함수들을 그대로 재사용한다 - 새
  // 코드를 또 만들어 복호화 로직이 두 벌로 갈라지는 걸 피한다.
  async function decryptLegacyCollectionsInMemory(legacyKey) {
    const savedKey = encryptionKey;
    const savedEnabled = encryptionEnabled;
    encryptionKey = legacyKey;
    encryptionEnabled = true;
    try {
      await Promise.all([
        loadTasks(), loadArchivedTasks(), loadRequests(), loadClaims(),
        loadSchedule(), loadAdhocTasks(), loadCompletionLog(),
        loadReportPrompts(), loadAnonymizeTerms(),
        loadArchivedRequests(), loadArchivedClaims(), loadArchivedAdhocTasks(),
        loadLearnedPhrases(), loadGeminiApiKey(),
      ]);
    } finally {
      encryptionKey = savedKey;
      encryptionEnabled = savedEnabled;
    }
  }

  // 비밀번호가 틀리면 verifier 복호화 단계에서 예외가 던져진다(AES-GCM
  // 인증 실패) - 그 검증을 통과한 뒤에만 나머지 컬렉션을 실제로 연다.
  async function verifyLegacyPasswordAndDecrypt(password) {
    const salt = await safeStorage.get(LEGACY_ENCRYPTION_SALT_KEY);
    const verifierStored = await safeStorage.get(LEGACY_ENCRYPTION_VERIFIER_KEY);
    if (!salt || !verifierStored) throw new Error('예전 잠금 정보를 찾을 수 없습니다.');
    const legacyKey = await deriveKeyFromPassword(password, salt, false);
    const decrypted = await decryptWithKey(legacyKey, verifierStored);
    if (decrypted !== LEGACY_ENCRYPTION_VERIFIER_PLAINTEXT) throw new Error('비밀번호가 올바르지 않습니다.');
    await decryptLegacyCollectionsInMemory(legacyKey);
  }

  async function skipLegacyMigration() {
    await safeStorage.set(LEGACY_MIGRATION_SKIPPED_KEY, '1');
    legacyLockDetected = false;
    render();
  }

  // js/04e-account-screens.js의 completeLogin()이 legacyMigrationPending일 때
  // 이 함수로 위임한다 - 이미 메모리에 평문으로 올라와 있는 예전 데이터를
  // 새 DEK로 재저장(로컬)하고 서버로 올린다.
  async function completeLegacyMigration(dek) {
    encryptionKey = dek;
    encryptionEnabled = true;
    encryptionLocked = false;
    needsInitialPasswordSetup = false;
    legacyMigrationPending = false;
    legacyLockDetected = false;
    accountGateMode = 'login';

    await persistSessionKey();
    startIdleLockTimer();

    dataReady = true;
    render();

    try {
      // 서버에 동기화되지 않는 컬렉션(보관함/학습 문구/Gemini API 키)은
      // 로컬 재저장만으로 마이그레이션이 끝난다 - 신규 계정도 이 값들은
      // 애초에 서버로 올리지 않는다(기존 설계, backlog.md 참고).
      await Promise.all([
        saveArchivedTasks(), saveArchivedRequests(), saveArchivedClaims(),
        saveArchivedAdhocTasks(), saveLearnedPhrases(), saveGeminiApiKey(),
      ]);

      // 서버 동기화 대상은 로컬 재저장(새 DEK로 재암호화) 후 completeLogin()과
      // 동일한 push→pull 순서를 명시적으로 기다린다 - save 함수 내부의
      // sync 훅은 fire-and-forget이라 순서를 보장하지 않는다.
      await Promise.all([
        saveTasks(), saveRequests(), saveClaims(), saveAdhocTasks(), saveSchedule(),
        saveCompletionLog(), saveReportPrompts(), saveAnonymizeTerms(),
      ]);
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
      console.error('마이그레이션 서버 동기화 실패(로컬 이전은 정상):', e);
      showToast('서버 동기화에 실패했습니다 - 로컬 데이터는 정상적으로 이전되었습니다.');
    }

    await safeStorage.delete(LEGACY_ENCRYPTION_ENABLED_KEY);
    await safeStorage.delete(LEGACY_ENCRYPTION_SALT_KEY);
    await safeStorage.delete(LEGACY_ENCRYPTION_VERIFIER_KEY);
    await safeStorage.delete(LEGACY_ENCRYPTION_PASSWORD_SET_AT_KEY);

    showToast('기존 데이터를 새 계정으로 이전했습니다.');
    runAutoBackupIfNeeded();
    checkStorageQuota();
  }

  // ── 화면: 예전 데이터 발견 ───────────────────────────────────────────
  function renderLegacyMigrationHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">기존 데이터 발견</h2>
              <p class="lock-screen-desc">이 브라우저에 예전 방식(로컬 전용 비밀번호)으로 암호화된 데이터가 남아있습니다. 그때 쓰던 비밀번호를 입력하면 새로 만드는 계정으로 데이터를 그대로 가져옵니다.</p>
              <label for="legacy-password-input" class="lock-password-label">예전 비밀번호</label>
              <input type="password" id="legacy-password-input" class="pw-input" placeholder="예전 잠금 비밀번호" autofocus>
              <div id="legacy-error" class="lock-error hidden">비밀번호가 올바르지 않습니다.</div>
              <button type="button" class="unlock-btn" id="legacy-continue-btn">확인하고 계속</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="legacy-skip-link">이 데이터는 무시하고 새로 시작</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLegacyMigrationEvents() {
    const input = document.getElementById('legacy-password-input');
    const btn = document.getElementById('legacy-continue-btn');
    const errEl = document.getElementById('legacy-error');

    const submit = async () => {
      const password = input.value;
      if (!password) return;
      btn.disabled = true;
      btn.textContent = '확인 중...';
      try {
        await verifyLegacyPasswordAndDecrypt(password);
        legacyMigrationPending = true;
        accountGateMode = 'signup';
        render();
      } catch (e) {
        errEl.textContent = '비밀번호가 올바르지 않습니다.';
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = '확인하고 계속';
        input.value = '';
        input.focus();
      }
    };
    btn.onclick = submit;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    document.getElementById('legacy-skip-link').onclick = (e) => {
      e.preventDefault();
      skipLegacyMigration();
    };
  }
