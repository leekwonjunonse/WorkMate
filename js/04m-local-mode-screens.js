/* ======================================================================
 * 04m-local-mode-screens.js
 * "서버 없이(모드 B)" 관련 화면들: ①최초 진입(비밀번호 입력 → 폴더 선택
 * → 즉시 잠금 해제, 새 폴더면 자연스럽게 최초 설정으로 전환) ②모드 B의
 * 로컬 계정(설정/로그인/복구코드/비밀번호 재설정). js/04l-local-mode-storage.js
 * (저장/암호화 계산)와 js/04c-account-crypto.js(순수 계산 함수)만 사용하고
 * 서버는 전혀 호출하지 않는다(docs/serverless-mode-design.md 3·7장).
 *
 * 2026-08-10: 최초 진입 화면을 "폴더 선택 먼저 → 로그인"에서 "비밀번호
 * 입력(로그인) 먼저 → 그 자리에서 폴더 선택창"으로 순서를 바꿨다
 * (renderLocalPreLoginHtml/bindLocalPreLoginEvents, 사용자 요청) - 기존에
 * 써본 폴더라면 비밀번호를 입력하고 폴더를 고르는 즉시 바로 잠금이 풀리고,
 * 한 번도 안 써본(비어있는) 폴더를 고르면 입력한 비밀번호는 그냥 버려지고
 * needsInitialPasswordSetup이 true가 되어 render()가 자동으로 최초 설정
 * 화면(renderLocalSetupHtml)을 보여준다 - 사용자가 "이 폴더가 새 폴더인지
 * 기존 폴더인지" 미리 알 필요가 없다. 이 화면에서 "서버 실행 모드로 이동"
 * 링크는 제거됐다(사용자 요청) - 모드 전환은 로그인 이후 "관리 도구 →
 * 사용 방식 변경"(openSwitchModeModal)에서만 가능하다.
 *
 * 2026-08-10: "최초 진입 시 모드 선택" 화면은 local.html(로컬)/server.html
 * (서버)로 메인페이지 자체가 분리되면서 사라졌다 - 모드 전환은 이제
 * performSwitchAppMode()가 반대쪽 HTML 파일로 이동시키는 방식으로 처리한다.
 * (local.html은 2026-08-10 이전엔 index.html이었다가 server.html과 이름을
 * 대칭으로 맞추기 위해 개명됨.)
 *
 * 2026-08-10: "실행할 때마다 폴더를 다시 지정해야 한다"는 사용자 보고 -
 * 브라우저가 File System Access 권한을 세션 사이에 기억하지 못하면(흔함)
 * queryPermission이 'prompt'로 돌아오는데, 기존엔 이 경우 무조건
 * showDirectoryPicker(OS 폴더 탐색창)부터 다시 띄웠다. 이제는 IndexedDB에
 * 남은 핸들을 localModeRememberedHandle로 보관해뒀다가, 권한만 재확인하는
 * 가벼운 화면(renderLocalReconnectHtml/bindLocalReconnectEvents, 버튼 1번
 * 클릭 → requestPermission)을 먼저 보여준다 - 폴더를 다시 찾을 필요가 없다.
 * ====================================================================== */

  // "관리 도구 → 사용 방식 변경"(js/10-render-toolbars.js switch-mode-btn) -
  // 로그인된 상태(모드 A/B 어느 쪽이든)에서 반대쪽 메인페이지(local.html↔
  // server.html)로 이동한다. docs/serverless-mode-design.md 7장: 모드 전환은
  // 자동 이관 없이 "설정 초기화 후 재선택"이라는 명시적 동작으로만 가능 -
  // 지금 있는 데이터는 지우지 않지만(모드 A는 서버 계정에, 모드 B는 그
  // 폴더에 그대로 남음) 반대쪽 페이지에서는 안 보이므로, 옮기려면 JSON
  // 백업/복원을 따로 거쳐야 한다. `openFullResetModal()`(js/26e-modal-full-reset.js)
  // 과 동일하게, 안내만 하고 끝내지 않고 그 자리에서 바로 백업을 받을 수
  // 있는 버튼을 함께 둔다.
  function openSwitchModeModal() {
    removeExistingModal();
    const targetPage = appMode === 'local' ? 'server.html' : 'local.html';
    const targetLabel = appMode === 'local' ? '🖥️ 서버 실행 모드' : '📁 서버 없이(로컬) 모드';
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('🔀', '사용 방식 변경')}
        <div class="file-attach-status" style="display:block; margin-bottom:14px; line-height:1.6;">
          지금 데이터는 지워지지 않지만, ${escapeHtml(targetLabel)}(${targetPage})에서는 곧바로 보이지 않습니다
          (로컬 모드는 같은 폴더를 다시 선택해야 하고, 서버 모드는 계정으로 다시 로그인해야 합니다).
          다른 방식에서도 이 데이터를 이어서 쓰려면 먼저 아래에서 JSON 백업을 받아두세요.
        </div>
        <button type="button" class="btn-secondary btn-sm" id="switch-mode-backup-btn" style="margin-bottom:14px;">📥 지금 JSON 백업 받기</button>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="switch-mode-close">닫기</button>
            <button type="button" class="btn-primary" id="switch-mode-confirm-btn">${escapeHtml(targetLabel)}(으)로 이동</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
    overlay.querySelector('#switch-mode-close').onclick = () => closeModal(overlay);
    overlay.querySelector('#switch-mode-backup-btn').onclick = () => exportToJson();
    overlay.querySelector('#switch-mode-confirm-btn').onclick = () => {
      closeModal(overlay);
      performSwitchAppMode();
    };
  }

  function performSwitchAppMode() {
    clearSessionKey(); // FR-11/12(js/04b-crypto-lock.js) - sessionStorage에 남은 DEK도 함께 비운다
    location.href = appMode === 'local' ? 'server.html' : 'local.html';
  }

  // js/04e-account-screens.js의 loadAccountSession()과 동일한 역할 - 이
  // 폴더에 이미 로컬 계정(auth)이 있는지만 보고 게이트 상태를 세운다.
  function loadLocalModeSession() {
    const hasAuth = !!(localModeStore && localModeStore.auth);
    encryptionEnabled = hasAuth;
    needsInitialPasswordSetup = !hasAuth;
    encryptionLocked = hasAuth; // 이번 세션에 DEK를 아직 못 구했으므로 일단 잠김 상태로 시작
  }

  // 폴더 핸들을 막 확보한 직후(최초 선택이든 세션 복원이든) 공통으로 타는
  // 이어달리기 - initData()와 폴더 선택 버튼 클릭 두 곳에서 재사용한다.
  async function proceedAfterLocalFolderReady() {
    await loadLocalModeStore();
    loadLocalModeSession();
    await loadNonSensitiveSettings();

    if (encryptionLocked) {
      const resumed = await tryResumeSessionFromStorage();
      if (resumed) { await loadSensitiveCollectionsAndFinish(); return; }
      render();
      return;
    }
    if (needsInitialPasswordSetup) {
      render();
      return;
    }
    await loadSensitiveCollectionsAndFinish();
  }

  // 로그인 성공 마무리 - js/04e-account-screens.js의 completeLogin()과 동일한
  // 구조지만 서버 동기화(sync*ToServer/FromServer)가 전혀 없다. safeStorage가
  // 이미 이 폴더로 라우팅돼 있으므로(js/04-storage.js) loadSensitiveCollectionsAndFinish()의
  // 기존 load*() 호출들은 손댈 필요 없이 그대로 폴더의 데이터를 읽는다.
  async function completeLocalLogin(dek) {
    encryptionKey = dek;
    encryptionEnabled = true;
    encryptionLocked = false;
    needsInitialPasswordSetup = false;
    localModeGateMode = 'login';

    await persistSessionKey(); // FR-11 재사용(js/04b-crypto-lock.js) - 서버 계정이든 로컬 계정이든 동일하게 동작
    startIdleLockTimer();

    dataReady = false;
    render();
    await loadSensitiveCollectionsAndFinish();
  }

  // ── 화면 ①: 서버 실행 안내(모드 A 최초 진입 시 1회) ────────────────
  // SETUP.md "방법 5" 기준 - 계정 서버(server/app)가 켜져 있지 않으면 로그인/
  // 가입 폼을 채워도 요청이 실패하기만 할 뿐이라, 그 전에 뭘 실행해야 하는지
  // 먼저 짚어준다. 이미 계정을 캐시해둔 브라우저(재방문)에는 다시 안 뜬다.
  function renderServerModeInfoHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">서버 실행 모드 시작하기</h2>
              <p class="lock-screen-desc">이 방식은 로그인/회원가입을 처리하는 서버(API)가 실행되어 있어야 동작합니다. 이미 서버가 켜져 있다면 바로 "계속하기"를 눌러도 됩니다.</p>
              <div class="callout-box" style="margin:10px 0; padding:12px; border-left:3px solid var(--sj-blue, #1a56db); background:rgba(26,86,219,.18); border-radius:6px; font-size:12.5px; line-height:1.8; color:rgba(255,255,255,.85); text-align:left;">
                <div><strong style="color:#fff;">처음 설정하는 PC라면</strong> 프로젝트 폴더에서 <code style="color:#8ab4ff;">setup.py</code> 실행 — 파이썬 가상환경 생성·패키지 설치·서버 실행까지 한 번에 처리합니다.</div>
                <div style="margin-top:6px;"><strong style="color:#fff;">이미 한 번 설정한 PC라면</strong> <code style="color:#8ab4ff;">start_servers.py</code>만 실행하면 됩니다.</div>
                <div style="margin-top:6px;">서버를 끄려면 <code style="color:#8ab4ff;">stop_servers.py</code>를 실행하세요(항상 별도 스크립트).</div>
                <div style="margin-top:6px;">정상 실행되면 이 PC는 <code style="color:#8ab4ff;">http://127.0.0.1:5500/server.html</code>, 같은 네트워크의 다른 기기는 <code style="color:#8ab4ff;">https://&lt;이 PC의 LAN IP&gt;:5501/server.html</code>로 접속할 수 있습니다.</div>
              </div>
              <p class="warn-text">자세한 설치 방법은 프로젝트의 SETUP.md를 참고하세요.</p>
              <button type="button" class="btn-primary lock-unlock-btn" id="server-info-continue-btn" style="margin-top:6px;">계속하기</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="server-info-back-link">📁 서버 없이(로컬) 모드로 이동</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindServerModeInfoEvents() {
    document.getElementById('server-info-continue-btn').onclick = () => {
      serverModeInfoDismissed = true;
      try { localStorage.setItem(SERVER_MODE_INFO_SEEN_KEY, '1'); } catch (e) { /* 저장 실패해도 이번 세션엔 위 플래그로 이미 넘어감 */ }
      render();
    };
    document.getElementById('server-info-back-link').onclick = (e) => {
      e.preventDefault();
      location.href = 'local.html';
    };
  }

  // ── 로컬 모드 시작 안내 화면(2026-08-12, 서버 모드 안내 화면과 대칭) ──────
  // "서버 없이(로컬) 모드"를 처음 쓰는 상황(=기억된 폴더가 아직 없음)에서,
  // 곧장 비밀번호 입력 화면(renderLocalPreLoginHtml)으로 보내는 대신 이
  // 모드가 뭔지("이 PC의 폴더에 저장, 서버 불필요") 한 번 짚어준다. 파일
  // 상단 주석(2026-08-10)에 적힌 대로 모드 전환 링크는 로그인 화면들에서
  // 이미 의도적으로 빠져 있으므로(관리 도구 → 사용 방식 변경에서만 가능),
  // 이 화면에도 서버 모드로 가는 링크를 넣지 않는다.
  function renderLocalModeInfoHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">서버 없이(로컬) 모드 시작하기</h2>
              <p class="lock-screen-desc">이 방식은 서버 없이, 이 PC(또는 저장 매체)의 폴더에 데이터를 직접 저장합니다. 다른 PC·휴대폰과 실시간으로 데이터를 공유하려면 서버 실행 모드가 더 적합합니다.</p>
              <div class="callout-box" style="margin:10px 0; padding:12px; border-left:3px solid var(--sj-blue, #1a56db); background:rgba(26,86,219,.18); border-radius:6px; font-size:12.5px; line-height:1.8; color:rgba(255,255,255,.85); text-align:left;">
                <div><strong style="color:#fff;">처음 사용하신다면</strong> 빈 폴더(또는 새로 만든 폴더)를 고르고 비밀번호를 설정하면, 그 폴더가 이 업무 데이터의 저장소가 됩니다.</div>
                <div style="margin-top:6px;"><strong style="color:#fff;">이미 사용 중이라면</strong> 같은 폴더를 다시 선택하면 방금 입력한 비밀번호로 바로 잠금이 풀립니다.</div>
                <div style="margin-top:6px;">폴더 저장 기능(File System Access API)은 <code style="color:#8ab4ff;">Chrome/Edge</code> 계열에서만 동작합니다 — Firefox/Safari에서는 이 모드를 쓸 수 없습니다.</div>
              </div>
              <p class="warn-text">서버 백업이 없는 방식입니다. 자세한 내용은 프로젝트의 SETUP.md를 참고하세요.</p>
              <button type="button" class="btn-primary lock-unlock-btn" id="local-info-continue-btn" style="margin-top:6px;">계속하기</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalModeInfoEvents() {
    document.getElementById('local-info-continue-btn').onclick = () => {
      localModeInfoDismissed = true;
      try { localStorage.setItem(LOCAL_MODE_INFO_SEEN_KEY, '1'); } catch (e) { /* 저장 실패해도 이번 세션엔 위 플래그로 이미 넘어감 */ }
      render();
    };
  }

  // ── 프라이버시 전용 모드 시작 안내 화면(2026-08-12, local-privacy.html 전용) ──
  // local-privacy.html도 FIXED_APP_MODE='local'이라 위 renderLocalModeInfoHtml과
  // 같은 진입 조건(appMode==='local' && 폴더 미선택)을 타지만, 내용은 다르다 -
  // 폴더 저장이라는 공통점보다 "이 페이지는 AI가 온디바이스로 고정되고 외부
  // 연결 옵션 자체가 없다"는 이 변형만의 차이(local-privacy.html 상단 주석,
  // js/10-render-toolbars.js의 안내 문구와 동일한 사실 관계)를 먼저 짚어준다.
  function renderPrivacyModeInfoHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">🔒 프라이버시 전용 모드 시작하기</h2>
              <p class="lock-screen-desc">서버 없이 이 PC(또는 저장 매체)의 폴더에 데이터를 저장하는 것은 "서버 없이(로컬) 모드"와 같지만, 이 페이지는 <strong>외부로 연결되는 기능 자체가 없습니다</strong>.</p>
              <div class="callout-box" style="margin:10px 0; padding:12px; border-left:3px solid var(--sj-blue, #1a56db); background:rgba(26,86,219,.18); border-radius:6px; font-size:12.5px; line-height:1.8; color:rgba(255,255,255,.85); text-align:left;">
                <div><strong style="color:#fff;">AI 요약/구조화</strong>는 이 PC 안에서 실행되는 온디바이스 AI로 고정되며, Ollama·Gemini 선택지 자체가 화면에 없습니다(설정으로 되돌릴 수도 없음).</div>
                <div style="margin-top:6px;"><strong style="color:#fff;">Google 계정 연동(캘린더 자동 동기화 등)</strong>도 이 페이지에는 로드되지 않습니다.</div>
                <div style="margin-top:6px;">폴더 선택·비밀번호·복구 코드 등 나머지 사용법은 "서버 없이(로컬) 모드"와 완전히 동일합니다.</div>
              </div>
              <p class="warn-text">외부 연결이 필요하면(Ollama/Gemini/캘린더 동기화) local.html을 이용하세요 - 이 페이지에서는 켤 수 없습니다. 자세한 내용은 프로젝트의 SETUP.md를 참고하세요.</p>
              <button type="button" class="btn-primary lock-unlock-btn" id="privacy-info-continue-btn" style="margin-top:6px;">계속하기</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindPrivacyModeInfoEvents() {
    document.getElementById('privacy-info-continue-btn').onclick = () => {
      privacyModeInfoDismissed = true;
      try { localStorage.setItem(PRIVACY_MODE_INFO_SEEN_KEY, '1'); } catch (e) { /* 저장 실패해도 이번 세션엔 위 플래그로 이미 넘어감 */ }
      render();
    };
  }

  // ── 화면 ①-1: 재연결 - 예전에 고른 폴더가 기억나 있지만 권한만 재확인 필요 ──
  // 브라우저가 세션 사이에 File System Access 권한을 기억하지 못하면(흔한 경우)
  // queryPermission이 'prompt'로 돌아온다 - 이때 예전처럼 showDirectoryPicker로
  // 폴더를 처음부터 다시 찾게 하는 대신, 기억해둔 핸들 그대로 requestPermission만
  // 다시 띄운다(브라우저의 작은 허용 팝업 1번으로 끝남, OS 폴더 탐색창이 아님).
  function renderLocalReconnectHtml() {
    const folderName = (localModeRememberedHandle && localModeRememberedHandle.name) || '이전 폴더';
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">${APP_NAME} 다시 연결</h2>
              <p class="lock-screen-desc">이전에 사용하던 폴더 <strong>"${escapeHtml(folderName)}"</strong>에 대한 접근 권한이 이번 세션에서 초기화되었습니다. 폴더를 다시 찾을 필요 없이, 아래 버튼으로 권한만 다시 확인하면 됩니다.</p>
              <div id="local-reconnect-error" class="lock-error hidden"></div>
              <button type="button" class="unlock-btn" id="local-reconnect-btn">폴더 다시 연결</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="local-reconnect-other-folder">다른 폴더 선택</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalReconnectEvents() {
    const btn = document.getElementById('local-reconnect-btn');
    const errEl = document.getElementById('local-reconnect-error');
    const showError = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };

    btn.onclick = async () => {
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = '연결 중...';
      try {
        await reconfirmLocalModeDirHandle();
        await proceedAfterLocalFolderReady();
      } catch (e) {
        showError(e.name === 'AbortError' ? '권한 요청이 취소되었습니다.' : (e.message || '권한을 다시 확인하지 못했습니다.'));
        btn.disabled = false;
        btn.textContent = '폴더 다시 연결';
      }
    };

    document.getElementById('local-reconnect-other-folder').onclick = (e) => {
      e.preventDefault();
      localModeRememberedHandle = null;
      render();
    };
  }

  // ── 화면 ②: 최초 진입 - 비밀번호 입력(로그인) 먼저, 폴더 선택은 그 다음 ──
  // 이미 써본 폴더면 이 화면에서 입력한 비밀번호로 폴더 선택 직후 바로 잠금이
  // 풀린다(별도의 "로그인" 화면을 한 번 더 거치지 않음). 한 번도 안 써본
  // 폴더를 고르면 이 비밀번호는 조용히 버려지고 최초 설정 화면으로 넘어간다.
  function renderLocalPreLoginHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">${APP_NAME} 로그인</h2>
              <p class="lock-screen-desc">이 폴더의 데이터를 열려면 비밀번호를 입력하고 로그인하세요. "로그인"을 누르면 저장 폴더를 선택하는 창이 뜹니다 — 기존에 쓰던 폴더를 고르면 방금 입력한 비밀번호로 바로 잠금이 풀립니다.</p>
              <label for="local-prelogin-password" class="lock-password-label">비밀번호</label>
              <input type="password" id="local-prelogin-password" class="pw-input" placeholder="비밀번호" autofocus>
              <div id="local-prelogin-error" class="lock-error hidden"></div>
              <button type="button" class="unlock-btn" id="local-prelogin-btn">로그인</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="local-prelogin-new-link">처음 사용하시나요? 새 폴더로 시작하기</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalPreLoginEvents() {
    const pwInput = document.getElementById('local-prelogin-password');
    const btn = document.getElementById('local-prelogin-btn');
    const errEl = document.getElementById('local-prelogin-error');

    const showError = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };
    const resetBtn = () => { btn.disabled = false; btn.textContent = '로그인'; };

    const submit = async () => {
      const password = pwInput.value;
      if (!password) { showError('비밀번호를 입력해주세요.'); return; }
      if (Date.now() < lockoutUntilTs) {
        const remain = Math.ceil((lockoutUntilTs - Date.now()) / 1000);
        showError(`너무 많이 틀렸습니다. ${remain}초 후 다시 시도해주세요.`);
        return;
      }
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = '확인 중...';

      // localModeDirHandle이 이미 있으면(직전 시도에서 비밀번호만 틀렸던
      // 경우) 폴더 선택창을 다시 띄우지 않고 이미 읽어둔 store를 그대로 쓴다.
      if (!localModeDirHandle) {
        try {
          await pickLocalModeFolder();
        } catch (e) {
          // 사용자가 네이티브 폴더 선택창을 취소하면 AbortError가 던져진다 -
          // 원래 영문 메시지 대신 이해하기 쉬운 문구로 바꿔서 보여준다.
          showError(e.name === 'AbortError' ? '폴더 선택이 취소되었습니다.' : (e.message || '폴더를 선택하지 못했습니다.'));
          resetBtn();
          return;
        }
        try {
          await loadLocalModeStore();
        } catch (e) {
          console.error('로컬 모드 폴더 읽기 실패:', e);
          localModeDirHandle = null;
          showError('폴더의 데이터를 읽지 못했습니다. 폴더를 다시 선택해주세요.');
          resetBtn();
          return;
        }
        loadLocalModeSession();
        await loadNonSensitiveSettings();
      }

      if (needsInitialPasswordSetup) {
        // 한 번도 안 써본 폴더 - 로그인할 기존 계정이 없으므로 방금 입력한
        // 비밀번호는 버리고 최초 설정 화면(renderLocalSetupHtml)으로 자연스럽게
        // 넘어간다(render()가 needsInitialPasswordSetup을 보고 알아서 그린다).
        render();
        return;
      }

      try {
        const dek = await unlockLocalModeWithPassword(password);
        clearFailedUnlockAttempts();
        await completeLocalLogin(dek);
      } catch (e) {
        registerFailedUnlockAttempt();
        showError('비밀번호가 올바르지 않습니다.');
        pwInput.value = '';
        pwInput.focus();
        resetBtn();
      }
    };

    btn.onclick = submit;
    pwInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    // 진짜 첫 사용자용 - 비밀번호 없이 곧장 폴더 선택으로. 고른 폴더에
    // 알고 보니 기존 계정이 있었다면 proceedAfterLocalFolderReady()가
    // renderLocalLoginHtml(비밀번호만 다시 묻는 화면)로 알아서 안내한다.
    document.getElementById('local-prelogin-new-link').onclick = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      try {
        await pickLocalModeFolder();
        await proceedAfterLocalFolderReady();
      } catch (err) {
        showError(err.name === 'AbortError' ? '폴더 선택이 취소되었습니다.' : (err.message || '폴더를 선택하지 못했습니다.'));
      }
    };
  }

  // ── 화면 ③-1: 로컬 최초 설정(비밀번호 생성) ─────────────────────────
  function renderLocalSetupHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">${APP_NAME} 로컬 잠금 설정</h2>
              <p class="lock-screen-desc">이 폴더의 데이터를 여는 비밀번호를 설정합니다. 서버가 없으므로 계정이 아니라 이 폴더 전용 잠금입니다.</p>
              <label class="lock-password-label" for="local-setup-password">비밀번호</label>
              <input type="password" id="local-setup-password" class="lock-password-input" placeholder="비밀번호 (8자 이상, 대문자로 시작, 특수문자 포함)" autofocus>
              <input type="password" id="local-setup-password-confirm" class="lock-password-input" placeholder="비밀번호 확인" style="margin-top:8px;">
              <div class="callout-box" style="margin-top:14px; padding:12px; border-left:3px solid #d97706; background:rgba(217,119,6,.22); border-radius:6px; color:rgba(255,255,255,.9); text-align:left;">
                <strong style="color:#ffcc80;">⚠️ 서버 백업이 없습니다.</strong> 비밀번호와 복구 코드를 모두 잃어버리면 어떤 방법으로도 이 폴더의 데이터를 복구할 수 없습니다.
              </div>
              <label class="checkbox-row" style="margin:12px 0;">
                <input type="checkbox" id="local-setup-ack">
                두 가지를 모두 잃어버리면 복구할 수 없다는 것을 이해했습니다.
              </label>
              <div id="local-setup-error" class="lock-error hidden"></div>
              <button type="button" class="btn-primary lock-unlock-btn" id="local-setup-submit-btn" disabled>다음</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="local-setup-back-link">다른 폴더 선택</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalSetupEvents() {
    const $ = (sel) => document.querySelector(sel);
    const ack = $('#local-setup-ack');
    const btn = $('#local-setup-submit-btn');
    const errEl = $('#local-setup-error');
    const showError = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };

    ack.onchange = () => { btn.disabled = !ack.checked; };

    btn.onclick = async () => {
      const password = $('#local-setup-password').value;
      const confirmPw = $('#local-setup-password-confirm').value;
      errEl.classList.add('hidden');
      try {
        const policyError = validatePasswordPolicy(password);
        if (policyError) throw new Error(policyError);
        if (password !== confirmPw) throw new Error('비밀번호 확인이 일치하지 않습니다.');
        if (!ack.checked) throw new Error('복구 불가 안내에 동의해주세요.');

        btn.disabled = true;
        btn.textContent = '처리 중...';
        const { dek, recoveryCode } = await setupLocalModeAuth(password);
        pendingLocalRecoveryCode = recoveryCode;
        pendingLocalDek = dek;
        localModeGateMode = 'recovery-reveal';
        render();
      } catch (e) {
        showError(e.message || '설정 중 오류가 발생했습니다.');
        btn.disabled = false;
        btn.textContent = '다음';
      }
    };

    $('#local-setup-back-link').onclick = (e) => {
      e.preventDefault();
      localModeDirHandle = null;
      localModeRememberedHandle = null; // 방금 고른(그러나 버리려는) 핸들로 재연결 화면이 뜨지 않도록
      render();
    };
  }

  // ── 화면 ③-2: 가입 직후 복구 코드 1회 노출 ───────────────────────────
  function renderLocalRecoveryRevealHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">복구 코드를 저장하세요</h2>
              <p class="lock-screen-desc">비밀번호를 잊었을 때 데이터를 복구할 수 있는 유일한 방법입니다. <strong>지금만 표시되며, 서버 백업이 없으므로 이 코드를 잃어버리면 그 누구도 복구해줄 수 없습니다.</strong></p>
              <div class="file-attach-status" style="display:block; text-align:center; font-family:monospace; font-size:16px; letter-spacing:1px; padding:14px;">${escapeHtml(pendingLocalRecoveryCode)}</div>
              <label class="checkbox-row" style="margin:14px 0;">
                <input type="checkbox" id="local-recovery-ack">
                안전한 곳(비밀번호 관리자, 종이 등)에 복구 코드를 저장했습니다.
              </label>
              <button type="button" class="btn-primary lock-unlock-btn" id="local-recovery-continue-btn" disabled>계속하기</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalRecoveryRevealEvents() {
    const ack = document.getElementById('local-recovery-ack');
    const btn = document.getElementById('local-recovery-continue-btn');
    ack.onchange = () => { btn.disabled = !ack.checked; };
    btn.onclick = async () => {
      const dek = pendingLocalDek;
      pendingLocalRecoveryCode = '';
      pendingLocalDek = null;
      await completeLocalLogin(dek);
    };
  }

  // ── 화면 ③-3: 로컬 로그인(비밀번호 재입력) ───────────────────────────
  function renderLocalLoginHtml() {
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">${APP_NAME} 잠금</h2>
              <p class="lock-screen-desc">이 폴더의 데이터를 열려면 비밀번호를 입력하세요.</p>
              <label for="local-login-password" class="lock-password-label">비밀번호</label>
              <input type="password" id="local-login-password" class="pw-input" placeholder="비밀번호" autofocus>
              <div id="local-login-error" class="lock-error hidden">비밀번호가 올바르지 않습니다.</div>
              <button type="button" class="unlock-btn" id="local-login-btn">잠금 해제</button>
              <p style="text-align:right; margin:6px 0 0;"><a href="#" id="local-login-forgot-link" style="font-size:13px;">비밀번호를 잊으셨나요?</a></p>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="local-login-other-folder">다른 폴더 사용</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalLoginEvents() {
    const input = document.getElementById('local-login-password');
    const btn = document.getElementById('local-login-btn');
    const errEl = document.getElementById('local-login-error');

    document.getElementById('local-login-forgot-link').onclick = (e) => {
      e.preventDefault();
      localModeGateMode = 'forgot';
      render();
    };
    document.getElementById('local-login-other-folder').onclick = (e) => {
      e.preventDefault();
      localModeDirHandle = null;
      localModeRememberedHandle = null; // 지금 폴더로 재연결 화면이 뜨지 않도록 - 완전히 새로 고르게 한다
      localModeStore = null;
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
        const dek = await unlockLocalModeWithPassword(password);
        clearFailedUnlockAttempts();
        await completeLocalLogin(dek);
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

  // ── 화면 ③-4: 비밀번호를 잊었을 때 - 곧장 복구 코드 입력(서버 왕복 없음) ──
  // docs/serverless-mode-design.md 3-1장: 복구 코드도 모르면 여기서 더 진행할
  // 방법이 없다는 걸 화면이 그대로 보여준다(억지로 다른 경로를 만들지 않음).
  // 서버 모드의 forgotPasswordStep(1~3)과 동일한 2단계 구성(본인확인 단계만 없음).
  function renderLocalForgotHtml() {
    const stepBody = localForgotStep === 1 ? `
      <label class="lock-password-label" for="local-forgot-code">복구 코드</label>
      <input type="text" id="local-forgot-code" class="lock-password-input" placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX" autofocus>
    ` : `
      <label class="lock-password-label" for="local-forgot-new-password">새 비밀번호</label>
      <input type="password" id="local-forgot-new-password" class="lock-password-input" placeholder="새 비밀번호 (8자 이상, 대문자로 시작, 특수문자 포함)" autofocus>
      <input type="password" id="local-forgot-new-password-confirm" class="lock-password-input" placeholder="새 비밀번호 확인" style="margin-top:8px;">
    `;
    return `
      <div class="lock-screen">
        ${renderLockHeroMarkup()}
        <div class="lock-wrap">
          <div class="lock-card">
            <div class="lock-card-topbar"></div>
            <div class="lock-screen-box">
              <h2 class="lock-screen-title">복구 코드로 비밀번호 재설정 (${localForgotStep}/2)</h2>
              <p class="lock-screen-desc">서버가 없어 본인 확인 절차 없이, 가입 시 저장해두신 복구 코드만으로 재설정합니다. 복구 코드도 모르면 이 폴더의 데이터는 복구할 수 없습니다.</p>
              ${stepBody}
              <div id="local-forgot-error" class="lock-error hidden"></div>
              <button type="button" class="btn-primary lock-unlock-btn" id="local-forgot-submit-btn" style="margin-top:10px;">${localForgotStep === 1 ? '확인' : '비밀번호 재설정'}</button>
              <p style="text-align:center; margin-top:10px;"><a href="#" id="local-forgot-cancel-link">로그인으로 돌아가기</a></p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindLocalForgotEvents() {
    const $ = (sel) => document.querySelector(sel);
    const errEl = $('#local-forgot-error');
    const showError = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };

    $('#local-forgot-cancel-link').onclick = (e) => {
      e.preventDefault();
      localForgotStep = 1;
      localForgotDek = null;
      localModeGateMode = 'login';
      render();
    };

    const btn = $('#local-forgot-submit-btn');
    btn.onclick = async () => {
      errEl.classList.add('hidden');
      btn.disabled = true;
      try {
        if (localForgotStep === 1) {
          const code = $('#local-forgot-code').value.trim();
          if (!code) throw new Error('복구 코드를 입력해주세요.');
          // AES-GCM 인증 실패 = 코드 오류가 여기서 바로 예외로 던져진다.
          localForgotDek = await unlockLocalModeWithRecoveryCode(code);
          localForgotStep = 2;
          render();
          return;
        }
        const pw = $('#local-forgot-new-password').value;
        const confirmPw = $('#local-forgot-new-password-confirm').value;
        const policyError = validatePasswordPolicy(pw);
        if (policyError) throw new Error(policyError);
        if (pw !== confirmPw) throw new Error('비밀번호 확인이 일치하지 않습니다.');

        await resetLocalModePassword(localForgotDek, pw);
        const dek = localForgotDek;
        localForgotStep = 1;
        localForgotDek = null;
        localModeGateMode = 'login';
        await completeLocalLogin(dek);
      } catch (e) {
        showError(e.message || '처리 중 오류가 발생했습니다.');
        btn.disabled = false;
      }
    };
  }
