/* ======================================================================
 * 14-events-common.js
 * 탭 전환, 통계 카드 클릭, 검색창 입력(한글 조합 처리 포함) 등 전체 탭 공통 이벤트
 * ====================================================================== */

  function attachCommonEvents() {
    const closeNoticeBannerBtn = document.getElementById('closeNoticeBannerBtn');
    if (closeNoticeBannerBtn) {
      closeNoticeBannerBtn.addEventListener('click', async () => {
        noticeBannerDismissed = true;
        await saveNoticeBannerDismissed();
        const banner = document.getElementById('noticeBanner');
        if (banner) {
          // 다른 배너들과 달리 슬라이드+페이드로 사라지게 한다(요구사항) -
          // 애니메이션 끝난 뒤에 완전히 감춘다(closing 클래스의 종료 상태만으로도
          // 시각적으로는 사라지지만, 남은 0-height 엘리먼트를 깔끔히 정리).
          banner.classList.add('notice-banner-closing');
          banner.addEventListener('animationend', () => banner.remove(), { once: true });
        }
      });
    }

    const closeBannerBtn = document.getElementById('closeBannerBtn');
    if (closeBannerBtn) {
      closeBannerBtn.addEventListener('click', () => {
        bannerDismissed = true;
        const banner = document.getElementById('alertBanner');
        if (banner) banner.style.display = 'none';
      });
    }

    // Design Ref: §5.2, §5.3 — Plan FR-02. 닫기 버튼이 없으므로(FR-04) dismiss
    // 플래그 저장 없이 기존 AI 설정 모달만 그대로 연다.
    const setGeminiKeyBannerBtn = document.getElementById('setGeminiKeyBannerBtn');
    if (setGeminiKeyBannerBtn) {
      setGeminiKeyBannerBtn.addEventListener('click', () => {
        openAiSettingsModal();
      });
    }

    // Design Ref: pwa-offline-support §2.2 — 브라우저 설치 프롬프트는 사용자
    // 제스처(클릭) 안에서만 띄울 수 있어 deferredInstallPrompt.prompt()를
    // 여기서 직접 호출한다. 각 프롬프트 이벤트는 1회용이라 사용 후 null로
    // 비운다(재사용 불가 - 다음 beforeinstallprompt를 다시 기다려야 함).
    const installAppBtn = document.getElementById('installAppBtn');
    if (installAppBtn) {
      installAppBtn.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        render();
      });
    }

    const closeInstallBannerBtn = document.getElementById('closeInstallBannerBtn');
    if (closeInstallBannerBtn) {
      closeInstallBannerBtn.addEventListener('click', () => {
        installBannerDismissed = true;
        const banner = document.getElementById('installBanner');
        if (banner) banner.style.display = 'none';
      });
    }

    const closeHttpWarningBannerBtn = document.getElementById('closeHttpWarningBannerBtn');
    if (closeHttpWarningBannerBtn) {
      closeHttpWarningBannerBtn.addEventListener('click', () => {
        httpWarningBannerDismissed = true;
        const banner = document.getElementById('httpWarningBanner');
        if (banner) banner.style.display = 'none';
      });
    }

    // Design Ref: pwa-offline-support §11 확장(2026-08-10) - 브라우저는 이미
    // 설치된 PWA를 스크립트로 강제 실행/전환해주는 API를 제공하지 않아서(의도된
    // 보안/UX 제한), 자동 전환 대신 "어디서 열면 되는지"를 안내만 한다.
    const pwaSwitchGuideBtn = document.getElementById('pwaSwitchGuideBtn');
    if (pwaSwitchGuideBtn) {
      pwaSwitchGuideBtn.addEventListener('click', () => {
        alert(
          '이 브라우저에는 이미 앱으로 설치되어 있습니다.\n\n' +
          'Windows: 작업 표시줄에 고정했거나 시작 메뉴에서 찾을 수 있는 "WorkMate Board" 아이콘을 클릭하면 설치된 앱 창에서 열립니다.\n' +
          'Mac: Dock 또는 Launchpad의 "WorkMate Board" 아이콘을 클릭하세요.\n\n' +
          '아이콘을 찾을 수 없다면, 이 브라우저의 주소창 오른쪽에 있는 설치 아이콘(⊕ 또는 컴퓨터 모양)을 눌러 다시 설치할 수 있습니다.'
        );
      });
    }

    const closePwaSwitchBannerBtn = document.getElementById('closePwaSwitchBannerBtn');
    if (closePwaSwitchBannerBtn) {
      closePwaSwitchBannerBtn.addEventListener('click', () => {
        pwaSwitchBannerDismissed = true;
        const banner = document.getElementById('pwaSwitchBanner');
        if (banner) banner.style.display = 'none';
      });
    }

    const addTaskBtn = document.getElementById('add-task-btn');
    if (addTaskBtn) {
      // "+ 새 Work Board 업무 추가"는 통합 등록 모달을 "Work Board"가 선택된
      // 상태로 연다. Board 탭 툴바와 Calendar 탭 툴바(js/10-render-toolbars.js)
      // 양쪽에 동일 id로 렌더링되므로, 특정 탭에서만 실행되는 attachBoardEvents()가
      // 아니라 매 render()마다 무조건 실행되는 여기서 바인딩해야 두 탭 모두에서 동작한다.
      addTaskBtn.addEventListener('click', () => openTaskModal(null, 'board'));
    }

    const tabBoard = document.getElementById('tab-board');
    const tabCalendar = document.getElementById('tab-calendar');
    const tabSchedule = document.getElementById('tab-schedule');
    const tabRequests = document.getElementById('tab-requests');
    const tabClaims = document.getElementById('tab-claims');
    const tabAdhoc = document.getElementById('tab-adhoc');
    if (tabBoard) tabBoard.addEventListener('click', () => { selectedScheduleIds.clear(); selectedRequestIds.clear(); selectedClaimIds.clear(); selectedAdhocIds.clear(); currentTab = 'board'; render(); });
    if (tabCalendar) tabCalendar.addEventListener('click', () => { selectedTaskIds.clear(); selectedScheduleIds.clear(); selectedRequestIds.clear(); selectedClaimIds.clear(); selectedAdhocIds.clear(); quickStatFilter = null; boardCategoryFilter = null; boardToolsMenuOpen = false; currentTab = 'calendar'; render(); });
    if (tabSchedule) tabSchedule.addEventListener('click', () => { selectedTaskIds.clear(); selectedRequestIds.clear(); selectedClaimIds.clear(); selectedAdhocIds.clear(); quickStatFilter = null; boardCategoryFilter = null; boardToolsMenuOpen = false; currentTab = 'schedule'; render(); });
    if (tabRequests) tabRequests.addEventListener('click', () => { selectedTaskIds.clear(); selectedScheduleIds.clear(); selectedClaimIds.clear(); selectedAdhocIds.clear(); quickStatFilter = null; boardCategoryFilter = null; boardToolsMenuOpen = false; currentTab = 'requests'; render(); });
    if (tabClaims) tabClaims.addEventListener('click', () => { selectedTaskIds.clear(); selectedScheduleIds.clear(); selectedRequestIds.clear(); selectedAdhocIds.clear(); quickStatFilter = null; boardCategoryFilter = null; boardToolsMenuOpen = false; currentTab = 'claims'; render(); });
    if (tabAdhoc) tabAdhoc.addEventListener('click', () => { selectedTaskIds.clear(); selectedScheduleIds.clear(); selectedRequestIds.clear(); selectedClaimIds.clear(); quickStatFilter = null; boardCategoryFilter = null; boardToolsMenuOpen = false; currentTab = 'adhoc'; render(); });
    
    const statActive = document.getElementById('stat-active-chip');
    if (statActive) statActive.addEventListener('click', () => {
      quickStatFilter = quickStatFilter === 'active' ? null : 'active';
      currentTab = 'board';
      render();
    });

    const statOverdue = document.getElementById('stat-overdue-chip');
    if (statOverdue) statOverdue.addEventListener('click', () => {
      quickStatFilter = quickStatFilter === 'overdue' ? null : 'overdue';
      currentTab = 'board';
      render();
    });

    const statReq = document.getElementById('stat-req-chip');
    if (statReq) statReq.addEventListener('click', () => { quickStatFilter = null; currentTab = 'requests'; render(); });

    const statClaim = document.getElementById('stat-claim-chip');
    if (statClaim) statClaim.addEventListener('click', () => { quickStatFilter = null; currentTab = 'claims'; render(); });

    const statCompleted = document.getElementById('stat-completed-chip');
    if (statCompleted) statCompleted.addEventListener('click', () => { quickStatFilter = null; currentTab = 'board'; currentFilter = '업무유형'; render(); });

    const searchInput = document.getElementById('search-input');
    if (searchInput) {
      let isComposing = false;
      let searchRenderTimer = null;
      const scheduleSearchRender = () => {
        // 같은 이벤트 틱에서 여러 번 예약되어도 마지막 한 번만 실행되도록 정리
        if (searchRenderTimer) clearTimeout(searchRenderTimer);
        // render()가 실행되면 검색창 DOM 자체가 새로 교체된다. 지연 시간이 0ms에 가까우면
        // 연속으로 빠르게 입력되는 한글 음절(글자마다 반복되는 compositionstart/end) 사이에
        // 렌더링이 끼어들어 조합 상태가 끊기면서 "빌링" → "빌ㅣ이"처럼 글자가 깨지는 문제가
        // 있었음. 타이핑이 실제로 잠시 멈췄을 때만(350ms) 렌더링하도록 충분히 debounce한다.
        searchRenderTimer = setTimeout(() => { searchRenderTimer = null; render(); }, 350);
      };
      searchInput.addEventListener('compositionstart', () => { isComposing = true; });
      searchInput.addEventListener('compositionend', (e) => {
        isComposing = false;
        searchQuery = e.target.value;
        scheduleSearchRender();
      });
      searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        // 한글 등 조합형 입력이 진행 중일 때는 재렌더링을 건너뛴다.
        if (isComposing) return;
        scheduleSearchRender();
      });
    }

    // 사내고객/사외고객/수시업무/정기업무 표 화면에서도 Work Board와 동일하게
    // 체크된 행을 키보드 Delete로 삭제할 수 있게 한다. attachCommonEvents()는
    // render()마다 다시 호출되므로, document 리스너는 window 플래그로 최초
    // 1회만 등록한다(중복 바인딩 방지 - Work Board의 handleBoardDeleteKeydown과
    // 동일한 패턴).
    if (!window._tableDeleteKeyBound) {
      window._tableDeleteKeyBound = true;
      document.addEventListener('keydown', handleTableDeleteKeydown);
    }
  }

  // 지금 활성화된 탭에 맞는 선택 삭제 함수를 찾아 Delete 키로 실행한다.
  // 모달이 열려있거나, 입력창에 포커스가 있거나, 선택된 항목이 없으면 무시한다
  // (Work Board 탭의 handleBoardDeleteKeydown과 동일한 안전장치).
  function handleTableDeleteKeydown(e) {
    if (e.key !== 'Delete') return;
    if (document.querySelector('.modal-overlay')) return;

    const active = document.activeElement;
    const isEditableTarget = active && (
      active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' || active.isContentEditable
    );
    if (isEditableTarget) return;

    if (currentTab === 'requests' && selectedRequestIds.size > 0) {
      deleteSelectedRequests();
    } else if (currentTab === 'claims' && selectedClaimIds.size > 0) {
      deleteSelectedClaims();
    } else if (currentTab === 'adhoc' && selectedAdhocIds.size > 0) {
      deleteSelectedAdhocTasks();
    } else if (currentTab === 'schedule' && selectedScheduleIds.size > 0) {
      deleteSelectedSchedule();
    }
  }

