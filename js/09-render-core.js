/* ======================================================================
 * 09-render-core.js
 * render(): 최상단 오케스트레이터. 헤더/통계/탭 골격을 그리고, 각 탭 콘텐츠 렌더 함수를 호출한 뒤 이벤트를 재바인딩함
 * ====================================================================== */

  function render() {
    // 2026-08-09: "서버 없이(모드 B)" 지원 - 모드 B인데 폴더 접근 권한이 아직
    // 없으면, 계정/잠금 게이트보다 먼저 이 화면을 보여준다
    // (js/04m-local-mode-screens.js). 모드 자체(appMode)는 2026-08-10부터
    // local.html/server.html 중 어느 파일을 열었는지로 고정되어 null일 수
    // 없다(FIXED_APP_MODE).
    // 2026-08-10: 이 화면은 "폴더부터 선택" 대신 "비밀번호 입력(로그인)부터"
    // 순서로 바뀌었다(renderLocalPreLoginHtml) - 폴더 선택은 로그인 버튼을
    // 누른 다음 그 자리에서 이어진다.
    // 2026-08-10: IndexedDB에 이전에 고른 폴더 핸들(localModeRememberedHandle)이
    // 남아있는데 권한만 'prompt'로 되돌아간 경우엔, 폴더를 처음부터 다시
    // 찾게(showDirectoryPicker) 하지 않고 같은 핸들로 권한만 재확인하는 가벼운
    // 재연결 화면을 먼저 보여준다(js/04l-local-mode-storage.js reconfirmLocalModeDirHandle).
    if (appMode === 'local' && !localModeDirHandle) {
      app.classList.add('board-app-fullbleed');
      // local-privacy.html도 appMode==='local'(FIXED_APP_MODE 동일)이라 이 if를
      // 그대로 타지만, 안내 화면만은 페이지별로 다른 걸 보여준다(둘 다
      // typeof PRIVACY_LOCKED_MODE로 안전하게 확인 - local.html/server.html에는
      // 이 상수 자체가 없음).
      const isPrivacyLocked = typeof PRIVACY_LOCKED_MODE !== 'undefined' && PRIVACY_LOCKED_MODE;
      if (localModeRememberedHandle) {
        app.innerHTML = renderLocalReconnectHtml();
        bindLocalReconnectEvents();
      } else if (isPrivacyLocked && !privacyModeInfoDismissed) {
        // 2026-08-12: renderLocalModeInfoHtml과 대칭이지만 이 페이지만의 차이
        // (온디바이스 AI 고정, Google 연동 없음)를 먼저 짚어준다.
        app.innerHTML = renderPrivacyModeInfoHtml();
        bindPrivacyModeInfoEvents();
      } else if (!isPrivacyLocked && !localModeInfoDismissed) {
        // 2026-08-12: 서버 모드의 renderServerModeInfoHtml과 대칭 - 기억된
        // 폴더가 없는(=진짜 처음 쓰는) 상황에서만 보여주고, "계속하기"를
        // 누르면 아래 로그인 화면으로 넘어간다(localModeInfoDismissed는
        // localStorage에 영속 저장 - 한 번 보면 이후로는 다시 안 뜸,
        // serverModeInfoDismissed와 동일한 설계, 사용자 요청으로 2026-08-12 변경).
        app.innerHTML = renderLocalModeInfoHtml();
        bindLocalModeInfoEvents();
      } else {
        app.innerHTML = renderLocalPreLoginHtml();
        bindLocalPreLoginEvents();
      }
      return;
    }

    // 2026-08-09: 계정 시스템(js/04c~e)이 로컬 전용 잠금을 완전히 대체 -
    // renderLockScreenHtml/renderPasswordRegistrationHtml(04b)은 더 이상 호출되지 않는다.
    if (encryptionLocked) {
      app.classList.add('board-app-fullbleed');
      if (appMode === 'local') {
        if (localModeGateMode === 'forgot') { app.innerHTML = renderLocalForgotHtml(); bindLocalForgotEvents(); }
        else { app.innerHTML = renderLocalLoginHtml(); bindLocalLoginEvents(); }
      } else {
        app.innerHTML = renderReauthHtml();
        bindReauthEvents();
      }
      return;
    }
    if (needsInitialPasswordSetup) {
      app.classList.add('board-app-fullbleed');
      if (appMode === 'local') {
        if (localModeGateMode === 'recovery-reveal') { app.innerHTML = renderLocalRecoveryRevealHtml(); bindLocalRecoveryRevealEvents(); }
        else { app.innerHTML = renderLocalSetupHtml(); bindLocalSetupEvents(); }
      } else if (legacyLockDetected && !legacyMigrationPending) {
        // 예전 데이터가 있고 아직 마이그레이션을 안 거쳤으면 계정 게이트보다
        // 먼저 이 화면을 보여준다(js/04k-migrate-legacy-lock.js). 모드 B는
        // 계정 시스템 자체가 오늘 신설이라 예전(2026-08-09 이전) 데이터일
        // 수가 없으므로 이 분기와 무관하다.
        app.innerHTML = renderLegacyMigrationHtml();
        bindLegacyMigrationEvents();
      } else if (!serverModeInfoDismissed) {
        // 서버 모드를 처음 고른 상태(이 브라우저에 캐시된 계정이 없음)라면
        // 로그인/가입 폼보다 먼저 서버 실행 안내를 한 번 보여준다(js/04m-local-mode-screens.js).
        app.innerHTML = renderServerModeInfoHtml();
        bindServerModeInfoEvents();
      } else {
        app.innerHTML = renderAccountGateHtml();
        bindAccountGateEvents();
      }
      return;
    }
    app.classList.remove('board-app-fullbleed');
    if (!dataReady) {
      app.innerHTML = '<div class="loading-msg">불러오는 중...</div>';
      return;
    }
    if (!scheduleMonth) scheduleMonth = currentYearMonth();

    // 검색창 등 입력 중이던 포커스/커서 위치를 재렌더 후 복원하기 위해 저장
    const activeEl = document.activeElement;
    const focusedId = activeEl && activeEl.id;
    const focusedSelStart = (focusedId && typeof activeEl.selectionStart === 'number') ? activeEl.selectionStart : null;
    const focusedSelEnd = (focusedId && typeof activeEl.selectionEnd === 'number') ? activeEl.selectionEnd : null;

    const stats = computeStats();

    const typeEntries = Object.entries(stats.byType);
    const legendHtml = typeEntries.length > 0 
      ? typeEntries.map(([type, count], idx) => `
          <li class="chart-legend-item">
            <span class="legend-dot" style="background-color: ${CHART_COLORS[idx % CHART_COLORS.length]}"></span>
            <span>${escapeHtml(type)} <strong>${count}건</strong></span>
          </li>
        `).join('')
      : '<li class="chart-legend-item" style="color: var(--text-muted);">완료된 업무 없음</li>';

    let html = '';

    // 상단 공지 배너 - 닫으면 NOTICE_BANNER_DISMISSED_KEY로 영구 저장되고,
    // "관리 도구 → 📢 공지 배너" 토글로 언제든 다시 켤 수 있다(15-events-board.js).
    html += noticeBannerDismissed ? '' : `<div id="noticeBanner" class="notice-banner">
      <div class="alert-banner-msg">
        <span class="alert-note">${escapeHtml(NOTICE_BANNER_MESSAGE)}</span>
      </div>
      <button type="button" id="closeNoticeBannerBtn" class="alert-close-btn">✕ 닫기</button>
    </div>`;

    // 지연/오늘마감 배너는 실제로 알릴 게 있을 때만 보여준다. 0건인데도 매번
    // 빨간 경고 배너가 뜨면("양치기 소년" 효과) 정작 진짜 지연이 생겼을 때
    // 사용자가 무디어져서 놓치기 쉬우므로, 평소엔 아예 표시하지 않는다.
    const hasUrgentAlerts = stats.overdueCount > 0 || stats.dueTodayCount > 0;
    html += (bannerDismissed || !hasUrgentAlerts) ? '' : `<div id="alertBanner" class="alert-banner">
      <div class="alert-banner-msg">
        ${stats.overdueCount > 0 ? `<span class="alert-pill">⚠️ 지연된 업무 ${stats.overdueCount}건</span>` : ''}
        ${stats.dueTodayCount > 0 ? `<span class="alert-pill">📌 오늘 마감 ${stats.dueTodayCount}건</span>` : ''}
        <span class="alert-note">보드에서 확인해보세요. (정기 JSON 백업 권장)</span>
      </div>
      <button type="button" id="closeBannerBtn" class="alert-close-btn">✕ 닫기</button>
    </div>`;

    // Design Ref: §5.1, §5.4 — Plan FR-01/FR-04. (2026-08-08: Ollama/Gemini
    // 선택형으로 전환되며 다시 공급자별로 분기) 선택된 공급자가 아직 설정
    // 안 된 동안만 노출하고, 닫기 버튼을 두지 않는다 - 설정을 등록하는 순간
    // 조건이 저절로 거짓이 되어 다음 render()에서 자동으로 사라지므로 별도
    // dismiss 상태가 필요 없다.
    const aiProviderConfigured = isAiProviderConfigured();
    html += aiProviderConfigured ? '' : `<div id="geminiApiKeyBanner" class="alert-banner">
      <div class="alert-banner-msg">
        <span class="alert-pill">🤖 ${aiProvider === 'gemini' ? 'Gemini API 키 미설정' : 'Ollama 서버 미설정'}</span>
        <span class="alert-note">${aiProvider === 'gemini'
          ? 'AI 요약/PPT 보고서 생성에 Gemini API 키가 필요합니다. (구글 계정으로 1분 안에 무료 발급 가능)'
          : 'AI 요약/PPT 보고서 생성에 필요합니다. (PC에 Ollama 설치 후 서버 주소만 등록하면 됩니다 · 단계별 안내 제공)'}</span>
      </div>
      <div>
        <button type="button" id="setGeminiKeyBannerBtn" class="btn-secondary">지금 설정하기</button>
      </div>
    </div>`;

    // Design Ref: pwa-offline-support §5.2. 상태가 사라지면(온라인 복귀)
    // 배너도 자동으로 사라져야 하므로 닫기 버튼을 두지 않는다.
    html += (typeof isAppOffline !== 'undefined' && isAppOffline) ? `<div id="offlineBanner" class="alert-banner">
      <div class="alert-banner-msg">
        <span class="alert-pill">📴 오프라인 상태</span>
        <span class="alert-note">마지막으로 불러온 데이터만 조회할 수 있습니다. 수정 사항은 온라인 상태가 되면 다시 시도해주세요.</span>
      </div>
    </div>` : '';

    // 2026-08-10: 오프라인 배너와 별개로, 온라인인데도 서버 동기화 자체가
    // 계속 실패하는 경우(서버 다운, 인증서 미신뢰 등)를 알린다 - 저장은
    // 로컬엔 항상 성공하므로 이게 없으면 사용자가 눈치챌 방법이 없었다
    // (js/04-storage.js debouncedSync/_runQueuedSync 참고).
    html += (appMode === 'server' && typeof syncHasPendingFailure !== 'undefined' && syncHasPendingFailure && !(typeof isAppOffline !== 'undefined' && isAppOffline)) ? `<div id="syncFailureBanner" class="alert-banner">
      <div class="alert-banner-msg">
        <span class="alert-pill">⚠️ 서버 동기화 실패</span>
        <span class="alert-note">이 기기의 변경사항이 로컬에는 저장됐지만 서버에는 아직 반영되지 못했습니다. 인터넷 연결과 서버 상태를 확인해주세요.</span>
      </div>
    </div>` : '';

    // 2026-08-10: LAN IP로 http://(평문)로 접속하면 비밀번호/토큰이 같은
    // Wi-Fi 안에서 그대로 노출된다 - https://<IP>:5501/로 접속하라고 안내한다.
    // 이 PC 자기 자신(127.0.0.1/localhost)은 위협 모델상 낮은 우선순위라 제외.
    const isPlaintextLanHttp = location.protocol === 'http:' && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost';
    html += (appMode === 'server' && isPlaintextLanHttp && !httpWarningBannerDismissed) ? `<div id="httpWarningBanner" class="alert-banner">
      <div class="alert-banner-msg">
        <span class="alert-pill">🔓 보안 연결 아님</span>
        <span class="alert-note">지금 http://로 접속되어 있어 비밀번호가 같은 네트워크에 그대로 노출될 수 있습니다. <code>https://${escapeHtml(location.hostname)}:5501/server.html</code>로 다시 접속해주세요(최초 1회 인증서 신뢰 필요).</span>
      </div>
      <div>
        <button type="button" id="closeHttpWarningBannerBtn" class="alert-close-btn">✕ 닫기</button>
      </div>
    </div>` : '';

    // Design Ref: pwa-offline-support §5.2. 설치는 순수 선택사항이라
    // geminiApiKeyBanner와 달리 닫기 버튼을 둔다(세션
    // 동안만 숨김 - 영구 dismiss 저장은 하지 않음, beforeinstallprompt는
    // 세션마다 새로 발생하므로 다음 접속에는 다시 조건이 평가됨).
    html += (typeof deferredInstallPrompt !== 'undefined' && deferredInstallPrompt && !installBannerDismissed) ? `<div id="installBanner" class="alert-banner">
      <div class="alert-banner-msg">
        <span class="alert-pill">📱 앱으로 설치 가능</span>
        <span class="alert-note">설치하면 홈 화면/독에서 바로 열 수 있습니다.</span>
      </div>
      <div>
        <button type="button" id="installAppBtn" class="btn-secondary">설치하기</button>
        <button type="button" id="closeInstallBannerBtn" class="alert-close-btn">✕ 닫기</button>
      </div>
    </div>` : '';

    // Design Ref: pwa-offline-support §11 확장(2026-08-10) - 이미 설치된 PWA를
    // 브라우저가 스크립트로 강제 전환/실행해주는 API는 없으므로(의도된 제한),
    // "지금 이 탭은 설치된 앱이 아니다 + 이 브라우저에 설치된 적이 있다"가 함께
    // 참일 때만 안내 배너로 유도한다(local.html/server.html 인라인 스크립트의
    // isRunningStandalone/pwaInstalledDetected 참고). 설치 배너와 달리 세션
    // dismiss만 하고 영구 저장은 하지 않는다 - 자주 있는 일은 아니지만 브라우저
    // 탭으로 들어올 때마다 다시 살짝 일러주는 편이 낫다고 판단.
    html += (typeof isRunningStandalone !== 'undefined' && !isRunningStandalone
      && typeof pwaInstalledDetected !== 'undefined' && pwaInstalledDetected
      && !pwaSwitchBannerDismissed) ? `<div id="pwaSwitchBanner" class="alert-banner">
      <div class="alert-banner-msg">
        <span class="alert-pill">🖥 앱으로 설치되어 있음</span>
        <span class="alert-note">지금은 브라우저 탭으로 열려 있습니다. 더 쾌적하게 쓰려면 설치된 앱 창으로 전환해보세요.</span>
      </div>
      <div>
        <button type="button" id="pwaSwitchGuideBtn" class="btn-secondary">여는 방법 보기</button>
        <button type="button" id="closePwaSwitchBannerBtn" class="alert-close-btn">✕ 닫기</button>
      </div>
    </div>` : '';

    html += `<div class="sticky-header">
      <div class="board-header">
        <div>
          <img src="${escapeHtml(DEFAULT_CI_LOGO_SRC)}" alt="Sejong Networks CI" class="header-ci-logo">
          <div class="editable-group">
            <h1 class="board-title" id="mainTitleDisplay" data-tooltip="클릭하여 수정">${escapeHtml(headerTitles.mainTitle)}</h1>
            <input type="text" class="edit-input main-input hidden" id="mainTitleInput" value="${escapeHtml(headerTitles.mainTitle)}">
            <div class="btn-group hidden" id="mainActionBtns">
              <button class="btn-icon btn-icon-save" id="saveMainBtn" data-tooltip="저장">✓</button>
              <button class="btn-icon btn-icon-cancel" id="cancelMainBtn" data-tooltip="취소">✕</button>
            </div>
          </div>

          <div class="editable-group">
            <p class="board-subtitle" id="subTitleDisplay" data-tooltip="클릭하여 수정">${escapeHtml(headerTitles.subTitle)}</p>
            <input type="text" class="edit-input sub-input hidden" id="subTitleInput" value="${escapeHtml(headerTitles.subTitle)}">
            <div class="btn-group hidden" id="subActionBtns">
              <button class="btn-icon btn-icon-save" id="saveSubBtn" data-tooltip="저장">✓</button>
              <button class="btn-icon btn-icon-cancel" id="cancelSubBtn" data-tooltip="취소">✕</button>
            </div>
          </div>
        </div>

        <div class="center-dashboard">
          <div class="chart-wrapper">
            <canvas id="monthlyDonutChart"></canvas>
          </div>
          <div class="chart-legend-container">
            <div class="chart-legend-title">이번달 완료 유형 (${stats.completedThisMonth}건)</div>
            <ul class="chart-legend-list">
              ${legendHtml}
            </ul>
          </div>
        </div>

        <div class="header-right">
          <!-- 헤더 디지털시계(2026-08-12) - 분 단위까지만 표시하고, 텍스트는
               js/09-render-core.js updateHeaderClock()가 별도 타이머로 이
               엘리먼트만 갱신한다(전체 render()를 매 분 다시 돌리지 않기 위함). -->
          <div class="header-clock" id="headerClock" data-tooltip="현재 시각">${escapeHtml(formatHeaderClock())}</div>
          <div class="stats-row">
            <div class="stat-chip clickable ${quickStatFilter === 'active' ? 'active' : ''}" id="stat-active-chip">진행 중<span class="num">${stats.activeCount}</span></div>
            <div class="stat-chip clickable ${quickStatFilter === 'overdue' ? 'active' : ''}" id="stat-overdue-chip">지연됨<span class="num" style="color:var(--overdue)">${stats.overdueCount}</span></div>
            <div class="stat-chip clickable" id="stat-completed-chip">이번달 완료<span class="num" style="color:var(--done)">${stats.completedThisMonth}</span></div>
            <div class="stat-chip clickable" id="stat-req-chip">사내고객 대기<span class="num" style="color:var(--req)">${stats.pendingRequests}</span></div>
            <div class="stat-chip clickable" id="stat-claim-chip">사외고객 대기<span class="num" style="color:var(--claim)">${stats.pendingClaims}</span></div>
          </div>
        </div>
      </div>

      <div class="tabs">
        <button class="tab-btn ${currentTab === 'board' ? 'active' : ''}" id="tab-board">${featureIcon('board')} Work Board</button>
        <button class="tab-btn ${currentTab === 'requests' ? 'active' : ''}" id="tab-requests">${featureIcon('sales-request')} 사내고객${stats.pendingRequests > 0 ? `<span class="badge-count">${stats.pendingRequests}</span>` : ''}</button>
        <button class="tab-btn ${currentTab === 'claims' ? 'active' : ''}" id="tab-claims">${featureIcon('customer-request')} 사외고객${stats.pendingClaims > 0 ? `<span class="badge-count claim">${stats.pendingClaims}</span>` : ''}</button>
        <button class="tab-btn ${currentTab === 'adhoc' ? 'active' : ''}" id="tab-adhoc">${featureIcon('adhoc')} 수시업무${stats.pendingAdhoc > 0 ? `<span class="badge-count">${stats.pendingAdhoc}</span>` : ''}</button>
        <button class="tab-btn ${currentTab === 'schedule' ? 'active' : ''}" id="tab-schedule">${featureIcon('schedule')} 정기업무 (${monthlyTasks.length})</button>
        <button class="tab-btn ${currentTab === 'calendar' ? 'active' : ''}" id="tab-calendar">📅 업무달력</button>
      </div>`;

    if (currentTab === 'board') html += renderBoardToolbar();
    else if (currentTab === 'calendar') html += renderCalendarToolbar();
    else if (currentTab === 'schedule') html += renderScheduleToolbar();
    else if (currentTab === 'requests') html += renderRequestsToolbar();
    else if (currentTab === 'adhoc') html += renderAdhocToolbar();
    else html += renderClaimsToolbar();

    html += `</div>
    <div style="padding-top:16px;">`;

    if (currentTab === 'board') html += renderBoardContent();
    else if (currentTab === 'calendar') html += renderCalendarContent();
    else if (currentTab === 'schedule') html += renderScheduleContent();
    else if (currentTab === 'requests') html += renderRequestsContent();
    else if (currentTab === 'adhoc') html += renderAdhocContent();
    else html += renderClaimsContent();

    html += `</div>`;

    html += `<div class="app-footer">${APP_NAME} · Created by Lee Kwon Jun</div>`;

    app.innerHTML = html;
    
    initOrUpdateChart(stats);
    updateStickyOffset();

    attachHeaderTitleEvents();
    attachCommonEvents();
    if (currentTab === 'board') attachBoardEvents();
    else if (currentTab === 'calendar') attachCalendarTabEvents();
    else if (currentTab === 'schedule') attachScheduleEvents();
    else if (currentTab === 'requests') attachRequestsEvents();
    else if (currentTab === 'adhoc') attachAdhocEvents();
    else attachClaimsEvents();

    // 검색창 등에서 입력 도중이었다면 포커스와 커서 위치를 그대로 복원
    if (focusedId) {
      const toRefocus = document.getElementById(focusedId);
      if (toRefocus) {
        toRefocus.focus();
        if (focusedSelStart !== null && typeof toRefocus.setSelectionRange === 'function') {
          try { toRefocus.setSelectionRange(focusedSelStart, focusedSelEnd); } catch (e) { /* 일부 input 타입은 미지원 - 무시 */ }
        }
      }
    }
  }

  // 컬럼 헤더(대기/진행중/검토대기/완료)가 메인 헤더 바로 아래에 고정되도록,
  // 메인 헤더(.sticky-header)의 실제 렌더링 높이를 측정해서 CSS 변수로 반영한다.
  // 대시보드 줄바꿈, 반응형 크기 변화 등으로 메인 헤더 높이가 바뀔 때마다
  // render() 시점 + 창 크기 변경 시점에 다시 계산되므로 매직 넘버에 의존하지 않는다.
  function updateStickyOffset() {
    const header = document.querySelector('.sticky-header');
    if (!header) return;
    // 메인 헤더와 컬럼 헤더 사이에 틈이 있으면 그 틈으로 스크롤되는 카드가 살짝
    // 비쳐 보이므로, 간격을 0으로(정확히 맞닿게) 두고 서브픽셀 반올림 오차까지
    // 대비해 1px 겹치도록 한다.
    document.documentElement.style.setProperty('--board-sticky-offset', (header.offsetHeight - 1) + 'px');
  }

  window.addEventListener('resize', () => updateStickyOffset());

  // 헤더 디지털시계(2026-08-12) - render()를 매 분 통째로 다시 돌리면 검색창
  // 포커스/드롭다운 열림 등 다른 화면 상태까지 흔들릴 수 있어서, 시계는
  // #headerClock 엘리먼트의 텍스트만 따로 갱신한다. render()가 다시 호출돼
  // 헤더가 새로 그려져도(예: 탭 전환) getElementById로 매번 새 엘리먼트를
  // 찾으므로 계속 정상 동작한다. 15초 주기면 분이 바뀐 지 최대 15초 안에는
  // 항상 반영되면서도 낭비가 크지 않다.
  function updateHeaderClock() {
    const el = document.getElementById('headerClock');
    if (el) el.textContent = formatHeaderClock();
  }
  setInterval(updateHeaderClock, 15000);
