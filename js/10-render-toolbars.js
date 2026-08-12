/* ======================================================================
 * 10-render-toolbars.js
 * 탭별 툴바(검색창, 필터, 액션 버튼) 렌더링
 * ====================================================================== */

  function renderBoardToolbar() {
    // 업무구분(카테고리) 드롭다운 - 사내고객/사외고객/수시업무/정기업무 탭 화면은 그대로
    // 두고, Work Board 탭을 벗어나지 않은 채로 해당 출처(source)의 카드만 즉시 걸러볼 수
    // 있게 함. 업무유형 드롭다운·검색창과는 서로 다른 조건이라 AND로 함께 적용된다
    // (renderBoardContent 참고). 카운트는 tasks 배열을 한 번만 순회해서 계산.
    const categorySourceCounts = { request: 0, claim: 0, adhoc: 0, schedule: 0 };
    tasks.forEach(t => {
      const s = t.source || 'board';
      if (categorySourceCounts[s] !== undefined) categorySourceCounts[s]++;
    });
    const categoryDefs = [
      { key: '', icon: '📋', label: '전체', count: tasks.length },
      { key: 'request', icon: '🤝', label: '사내고객', count: categorySourceCounts.request },
      { key: 'claim', icon: '📞', label: '사외고객', count: categorySourceCounts.claim },
      { key: 'adhoc', icon: '📝', label: '수시업무', count: categorySourceCounts.adhoc },
      { key: 'schedule', icon: '🔄', label: '정기업무', count: categorySourceCounts.schedule }
    ];
    const categoryFilterSelectHtml = `<select id="category-filter-select" data-tooltip="업무구분(출처)별로 Work Board 카드를 걸러봅니다">
      ${categoryDefs.map(c => `<option value="${c.key}" ${(boardCategoryFilter || '') === c.key ? 'selected' : ''}>${c.icon} ${c.key ? c.label : '업무구분 전체'} (${c.count})</option>`).join('')}
    </select>`;

    let html = `<div class="toolbar">
      <div class="toolbar-left">
        <select id="filter-select">
          <option value="업무유형" ${currentFilter === '업무유형' ? 'selected' : ''}>🏷️ 업무유형 전체</option>
          ${types.map(t => `<option value="${t}" ${currentFilter === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
        ${categoryFilterSelectHtml}
        <input type="text" id="search-input" placeholder="🔍 업무명, 시스템, 메모 검색..." value="${escapeHtml(searchQuery)}" style="width:200px;">
        <button class="btn-secondary btn-sm" id="manage-types-btn">⚙️ 유형 관리</button>
        <div class="view-mode-toggle" role="group" aria-label="카드 보기 방식">
          <button type="button" class="view-mode-btn ${boardCardViewMode === 'standard' ? 'active' : ''}" data-mode="standard" data-tooltip="유형·우선순위·시스템 등 모든 정보를 표시합니다">🗂 표준보기</button>
          <button type="button" class="view-mode-btn ${boardCardViewMode === 'compact' ? 'active' : ''}" data-mode="compact" data-tooltip="제목과 마감 정보만 간단히 표시합니다(나머지는 마우스를 올리면 나타남)">📃 간략보기</button>
        </div>
      </div>
      <div class="toolbar-right">
        <button class="btn-report" id="ppt-report-btn" data-tooltip="Work Board·수시업무 데이터로 활동 로그를 자동 생성하고, {{토큰}}이 있는 PPTX 템플릿에 AI로 채워넣어 PPT 보고서를 만듭니다">${featureIcon('report')} 보고서 생성</button>
        <div class="toolbar-dropdown-wrap" id="board-tools-wrap">
          <button class="btn-secondary btn-sm" id="board-tools-btn">${toolIcon('archive', 15)} 관리 도구 <span class="tool-caret">${toolIcon('chevron', 12)}</span></button>
          <div class="toolbar-dropdown-menu ${boardToolsMenuOpen ? '' : 'hidden'}" id="board-tools-menu">
            <div class="toolbar-dropdown-header">
              <span>관리 도구</span>
              <button type="button" class="toolbar-dropdown-close" id="board-tools-close-btn">${toolIcon('close', 15)}</button>
            </div>
            <div class="toolbar-dropdown-body">

            <div class="tool-group">
              <div class="tool-group-label">분석 및 설정</div>
              <button type="button" class="tool-row" id="ai-settings-btn">
                <span class="tool-row-icon">${toolIcon('ai')}</span>
                <span class="tool-row-text"><span class="tool-row-label">AI 설정</span><span class="tool-row-desc">AI 요약/보고서 생성에 쓰이는 Ollama 서버 주소·모델 관리</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <button type="button" class="tool-row" id="archive-btn">
                <span class="tool-row-icon">${toolIcon('archive')}</span>
                <span class="tool-row-text"><span class="tool-row-label">보관함</span><span class="tool-row-desc">완료 후 ${ARCHIVE_AFTER_DAYS}일 지난 업무 검색·복원</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <button type="button" class="tool-row" id="trend-chart-btn">
                <span class="tool-row-icon">${toolIcon('chart')}</span>
                <span class="tool-row-text"><span class="tool-row-label">월별 추이</span><span class="tool-row-desc">최근 6개월 완료 건수 그래프</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <button type="button" class="tool-row" id="phrases-manage-btn">
                <span class="tool-row-icon">💬</span>
                <span class="tool-row-text"><span class="tool-row-label">문구 학습 관리</span><span class="tool-row-desc">자주 쓰는 문구 등록 - 입력 중 자동완성으로 추천</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
            </div>

            <div class="tool-group">
              <div class="tool-group-label">백업 및 데이터 관리</div>
              <button type="button" class="tool-row" id="export-csv-btn">
                <span class="tool-row-icon">${toolIcon('table')}</span>
                <span class="tool-row-text"><span class="tool-row-label">엑셀(CSV) 내보내기</span><span class="tool-row-desc">지금 보이는 데이터를 CSV로 저장</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <button type="button" class="tool-row" id="export-btn">
                <span class="tool-row-icon">${toolIcon('download')}</span>
                <span class="tool-row-text"><span class="tool-row-label">JSON 백업</span><span class="tool-row-desc">전체 데이터를 JSON 파일로 저장</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <button type="button" class="tool-row ${exportDirHandle ? 'tool-row-active' : ''}" id="export-dir-btn">
                <span class="tool-row-icon">${toolIcon('folder')}</span>
                <span class="tool-row-text"><span class="tool-row-label">저장 폴더 지정</span><span class="tool-row-desc">${exportDirHandle ? `연결됨: ${escapeHtml(exportDirHandle.name)}` : '백업이 자동 저장될 폴더를 미리 지정'}</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              ${exportDirHandle ? `<button type="button" class="tool-row tool-row-sub" id="export-dir-clear-btn">
                <span class="tool-row-icon">${toolIcon('folder-x')}</span>
                <span class="tool-row-text"><span class="tool-row-label">저장 폴더 해제</span><span class="tool-row-desc">연결을 끊고 다운로드 방식으로 되돌리기</span></span>
              </button>` : ''}
              <button type="button" class="tool-row" id="autobackup-btn">
                <span class="tool-row-icon">${toolIcon('history')}</span>
                <span class="tool-row-text"><span class="tool-row-label">자동백업 복원</span><span class="tool-row-desc">날짜별 자동 저장본으로 되돌리기</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <button type="button" class="tool-row" id="import-btn">
                <span class="tool-row-icon">${toolIcon('upload')}</span>
                <span class="tool-row-text"><span class="tool-row-label">복원/불러오기</span><span class="tool-row-desc">JSON 백업 파일에서 데이터 복원</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <input type="file" id="import-file-input" accept=".json" style="display:none;">
              <button type="button" class="tool-row" id="mobile-import-btn">
                <span class="tool-row-icon">${toolIcon('upload')}</span>
                <span class="tool-row-text"><span class="tool-row-label">📱 모바일에서 만든 업무 가져오기</span><span class="tool-row-desc">mobile-quick-add 페이지에서 내보낸 파일 병합(기존 데이터는 안 지워짐)</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              <input type="file" id="mobile-import-file-input" accept=".json" style="display:none;">
              <!-- 2026-08-10: 로컬 모드에서는 숨김 - 이 기능은 Power Automate 같은 외부
                   도구가 읽을 수 있도록 의도적으로 암호화하지 않는데(js/04b-crypto-lock.js
                   상단 설계 주석 참고), 로컬 모드는 "이 폴더는 암호화되어 저장됨"이 핵심
                   전제라 그걸 사용자 모르게 깨뜨리는 평문 사본이 생기는 걸 막는다. -->
              ${appMode === 'local' ? '' : `<button type="button" class="tool-row ${fileHandle ? 'tool-row-active' : ''}" id="local-file-sync-btn">
                <span class="tool-row-icon">${toolIcon('link')}</span>
                <span class="tool-row-text"><span class="tool-row-label">로컬 파일 동기화</span><span class="tool-row-desc">${fileHandle ? `연결됨: ${escapeHtml(fileHandle.name)}` : '같은 폴더 JSON으로 실시간 동기화 (Chrome·Edge)'}</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>`}
              <button type="button" class="tool-row" id="backup-encryption-btn">
                <span class="tool-row-icon">${toolIcon('shield')}</span>
                <span class="tool-row-text"><span class="tool-row-label">암호화 백업</span><span class="tool-row-desc">외부로 반출할 백업 파일을 비밀번호로 암호화(.json.enc/.csv.enc)</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
            </div>

            <div class="tool-group">
              <div class="tool-group-label">환경설정</div>
              <div class="tool-row tool-row-toggle">
                <span class="tool-row-icon">${toolIcon('stamp')}</span>
                <span class="tool-row-text"><span class="tool-row-label">완료 도장 애니메이션</span><span class="tool-row-desc">'완료' 이동 시 도장 효과 표시</span></span>
                <button type="button" class="toggle-switch ${completionStampEnabled ? 'on' : ''}" id="completion-stamp-toggle" role="switch" aria-checked="${completionStampEnabled}">
                  <span class="toggle-switch-knob"></span>
                </button>
              </div>
              <div class="tool-row tool-row-toggle">
                <span class="tool-row-icon">${toolIcon('megaphone')}</span>
                <span class="tool-row-text"><span class="tool-row-label">공지 배너</span><span class="tool-row-desc">상단 공지 배너 표시 여부</span></span>
                <button type="button" class="toggle-switch ${noticeBannerDismissed ? '' : 'on'}" id="notice-banner-toggle" role="switch" aria-checked="${!noticeBannerDismissed}">
                  <span class="toggle-switch-knob"></span>
                </button>
              </div>
              <div class="tool-row tool-row-toggle">
                <span class="tool-row-icon">${toolIcon('info')}</span>
                <span class="tool-row-text"><span class="tool-row-label">툴팁 표시</span><span class="tool-row-desc">버튼에 마우스를 올렸을 때 도움말 풍선 표시</span></span>
                <button type="button" class="toggle-switch ${tooltipsEnabled ? 'on' : ''}" id="tooltips-toggle" role="switch" aria-checked="${tooltipsEnabled}">
                  <span class="toggle-switch-knob"></span>
                </button>
              </div>
              <div class="tool-row tool-row-toggle">
                <span class="tool-row-icon">${toolIcon('moon')}</span>
                <span class="tool-row-text"><span class="tool-row-label">다크모드</span><span class="tool-row-desc">어두운 배경 화면으로 전환</span></span>
                <button type="button" class="toggle-switch ${darkModeEnabled ? 'on' : ''}" id="dark-mode-toggle" role="switch" aria-checked="${darkModeEnabled}">
                  <span class="toggle-switch-knob"></span>
                </button>
              </div>
              <div class="tool-row tool-row-toggle">
                <span class="tool-row-icon">${toolIcon('qrcode')}</span>
                <span class="tool-row-text"><span class="tool-row-label">QR 공유</span><span class="tool-row-desc">업무 모달에 "QR로 공유" 버튼 표시(휴대폰 카메라로 읽기 전용 스캔, PC 밖 네트워크 전송 없음)</span></span>
                <button type="button" class="toggle-switch ${qrShareEnabled ? 'on' : ''}" id="qr-share-toggle" role="switch" aria-checked="${qrShareEnabled}">
                  <span class="toggle-switch-knob"></span>
                </button>
              </div>
              <button type="button" class="tool-row" id="gcal-sync-btn">
                <span class="tool-row-icon">${toolIcon('calendar')}</span>
                <span class="tool-row-text"><span class="tool-row-label">캘린더 연동</span><span class="tool-row-desc">ICS 파일로 캘린더 내보내기/가져오기</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>
              ${(typeof PRIVACY_LOCKED_MODE !== 'undefined' && PRIVACY_LOCKED_MODE) ? '' : `<button type="button" class="tool-row" id="switch-mode-btn">
                <span class="tool-row-icon">${toolIcon('swap')}</span>
                <span class="tool-row-text"><span class="tool-row-label">사용 방식 변경</span><span class="tool-row-desc">현재: ${appMode === 'local' ? '📁 서버 없이(로컬) 모드' : '🖥️ 서버 실행 모드'} · 다른 방식의 메인페이지로 이동</span></span>
                <span class="tool-row-chevron">${toolIcon('chevron', 16)}</span>
              </button>`}
              <!-- local-privacy.html(PRIVACY_LOCKED_MODE)에서는 위 "사용 방식 변경"을 뺀다 -
                   이 페이지에서 server.html/local.html로 한 번에 넘어가는 링크를 남겨두면
                   "온디바이스 외 선택지가 없다"는 이 페이지의 취지가 흐려진다. 필요하면
                   주소창에 직접 local.html/server.html을 입력해서 이동해야 한다. -->
              ${(typeof PRIVACY_LOCKED_MODE !== 'undefined' && PRIVACY_LOCKED_MODE) ? `<div class="tool-row-desc" style="padding:8px 14px; color:var(--text-muted);">🔒 프라이버시 전용 모드 - 온디바이스 AI 외 외부 연결 기능(Ollama·Gemini·캘린더 자동연동)이 이 페이지에는 없습니다.</div>` : ''}
            </div>

            <div class="tool-group tool-group-danger">
              <button type="button" class="tool-row tool-row-danger" id="reset-data-btn">
                <span class="tool-row-icon">${toolIcon('trash')}</span>
                <span class="tool-row-text"><span class="tool-row-label">데이터 초기화</span><span class="tool-row-desc">테스트용 사내/사외고객·정기·수시업무 데이터 삭제 (Work Board 카드는 유지)</span></span>
              </button>
              <button type="button" class="tool-row tool-row-danger" id="full-reset-btn">
                <span class="tool-row-icon">${toolIcon('trash')}</span>
                <span class="tool-row-text"><span class="tool-row-label">전체 초기화</span><span class="tool-row-desc">Work Board 카드·API 키·저장 프롬프트까지 이 브라우저의 모든 업무 데이터 삭제</span></span>
              </button>
            </div>

            </div>
          </div>
        </div>
        <button class="btn-secondary" id="paste-email-btn" data-tooltip="드래그앤드롭이 어려운 환경에서, 메일 제목/본문을 직접 붙여넣어 워크카드를 만듭니다">📋 메일 붙여넣기</button>
        <button class="btn-primary" id="add-task-btn">+ 새 Work Board 업무 추가</button>
      </div>
    </div>`;

    if (selectedTaskIds.size > 0) {
      html += `<div class="bulk-action-bar" id="bulk-action-bar">
        <span><span class="bulk-count">${selectedTaskIds.size}건</span> 선택됨</span>
        <select id="bulk-status-select">
          ${COLUMNS.map(c => `<option value="${c}">${c}</option>`).join('')}
        </select>
        <button class="btn-secondary" id="bulk-move-btn">선택 이동</button>
        <button class="card-delete-btn" id="bulk-delete-btn">선택 삭제</button>
        <button class="btn-secondary" id="bulk-clear-btn">선택 해제</button>
      </div>`;
    }

    return html;
  }

  function renderCalendarToolbar() {
    const filterDefs = [
      { key: 'board', label: 'Work Board', color: 'var(--primary)' },
      { key: 'schedule', label: '정기업무', color: '#334155' },
      { key: 'request', label: '사내고객', color: 'var(--req)' },
      { key: 'claim', label: '사외고객', color: 'var(--claim)' },
      { key: 'adhoc', label: '수시업무', color: 'var(--adhoc)' }
    ];
    const checkboxesHtml = filterDefs.map(f => `
      <label class="cal-filter-item" style="color:${f.color};">
        <input type="checkbox" class="cal-filter-checkbox" data-key="${f.key}" ${calendarFilters[f.key] ? 'checked' : ''}>
        ${f.label}
      </label>`).join('');

    const viewToggle = `<div class="cal-view-toggle">
      <button class="cal-view-btn ${calendarViewMode === 'board' ? 'active' : ''}" id="cal-view-board">${featureIcon('board')} 보드 달력</button>
      <button class="cal-view-btn ${calendarViewMode === 'google' ? 'active' : ''}" id="cal-view-google">🗓 구글 캘린더</button>
    </div>`;

    if (calendarViewMode === 'google') {
      return `<div class="toolbar">
        <div class="toolbar-left">
          ${viewToggle}
          <span class="toolbar-hint">내 구글 캘린더 화면을 그대로 보여줍니다.</span>
        </div>
        <div class="toolbar-right">
          ${gcalEmbedUrl ? `<button class="btn-secondary" id="gcal-change-btn">⚙️ 연동 설정 변경</button>` : ''}
        </div>
      </div>`;
    }

    return `<div class="toolbar">
      <div class="toolbar-left">
        ${viewToggle}
        <span class="toolbar-hint">등록된 업무의 마감일 기반 캘린더 뷰입니다. 드래그 앤 드롭으로 마감일을 변경할 수 있습니다.</span>
      </div>
      <div class="toolbar-right" style="align-items:center; gap:16px;">
        <div class="cal-filter-group">${checkboxesHtml}</div>
        <button class="btn-secondary" id="ics-export-btn" data-tooltip="현재 필터된 업무를 표준 캘린더 파일로 저장 → 구글캘린더에서 가져오기">📤 구글캘린더로 내보내기(.ics)</button>
        <button class="btn-primary" id="add-task-btn">+ 새 Work Board 업무 추가</button>
      </div>
    </div>`;
  }

  function renderScheduleToolbar() {
    let html = `<div class="toolbar">
      <div class="toolbar-left">
        <label class="toolbar-inline-label">대상 월</label>
        <input type="month" id="schedule-month" value="${scheduleMonth}">
        <input type="text" id="search-input" placeholder="🔍 업무명, 시스템 검색..." value="${escapeHtml(searchQuery)}" style="width:200px;">
      </div>
      <div class="toolbar-right">
        <button class="btn-secondary" id="schedule-history-btn">🗂 완료 이력</button>
        <div class="sched-excel-btn-group">
          <button class="btn-secondary" id="sched-template-btn" data-tooltip="엑셀 업로드용 표준 양식(헤더+예시 2행)을 다운로드합니다">📥 양식 다운로드</button>
          <button class="btn-secondary" id="sched-upload-btn" data-tooltip="엑셀 파일로 정기업무를 한 번에 등록합니다">📤 일괄 업로드</button>
          <button class="btn-secondary" id="sched-export-btn" data-tooltip="선택된 항목(없으면 현재 목록 전체)을 엑셀 파일로 다운로드합니다">💾 내역 다운로드</button>
        </div>
        <button class="btn-secondary" id="add-sched-btn">+ 정기업무 추가</button>
        <button class="btn-primary" id="add-all-btn">이번 월 전체 보드에 추가</button>
      </div>
    </div>`;

    if (selectedScheduleIds.size > 0) {
      html += `<div class="bulk-action-bar" id="sched-bulk-action-bar">
        <span><span class="bulk-count">${selectedScheduleIds.size}건</span> 선택됨</span>
        <button class="card-delete-btn" id="sched-bulk-delete-btn">선택 삭제</button>
        <button class="btn-secondary" id="sched-bulk-clear-btn">선택 해제</button>
      </div>`;
    }

    return html;
  }

  function renderRequestsToolbar() {
    let html = `<div class="toolbar">
      <div class="toolbar-left">
        <input type="text" id="search-input" placeholder="🔍 영업사원, 요청내용 검색..." value="${escapeHtml(searchQuery)}" style="width:220px;">
      </div>
      <div class="toolbar-right">
        <button class="btn-req" id="add-request-btn">+ 사내고객 요청사항 등록</button>
      </div>
    </div>`;

    if (selectedRequestIds.size > 0) {
      html += `<div class="bulk-action-bar" id="req-bulk-action-bar">
        <span><span class="bulk-count">${selectedRequestIds.size}건</span> 선택됨</span>
        <button class="card-delete-btn" id="req-bulk-delete-btn">선택 삭제</button>
        <button class="btn-secondary" id="req-bulk-clear-btn">선택 해제</button>
      </div>`;
    }

    return html;
  }

  function renderClaimsToolbar() {
    let html = `<div class="toolbar">
      <div class="toolbar-left">
        <input type="text" id="search-input" placeholder="🔍 고객/회사명, 민원내용 검색..." value="${escapeHtml(searchQuery)}" style="width:220px;">
      </div>
      <div class="toolbar-right">
        <button class="btn-claim" id="add-claim-btn">+ 사외고객 요청사항 등록</button>
      </div>
    </div>`;

    if (selectedClaimIds.size > 0) {
      html += `<div class="bulk-action-bar" id="claim-bulk-action-bar">
        <span><span class="bulk-count">${selectedClaimIds.size}건</span> 선택됨</span>
        <button class="card-delete-btn" id="claim-bulk-delete-btn">선택 삭제</button>
        <button class="btn-secondary" id="claim-bulk-clear-btn">선택 해제</button>
      </div>`;
    }

    return html;
  }

  function renderAdhocToolbar() {
    let html = `<div class="toolbar">
      <div class="toolbar-left">
        <input type="text" id="search-input" placeholder="🔍 업무명, 시스템 검색..." value="${escapeHtml(searchQuery)}" style="width:220px;">
      </div>
      <div class="toolbar-right">
        <button class="btn-primary" id="add-adhoc-btn">+ 수시업무 등록</button>
      </div>
    </div>`;

    if (selectedAdhocIds.size > 0) {
      html += `<div class="bulk-action-bar" id="adhoc-bulk-action-bar">
        <span><span class="bulk-count">${selectedAdhocIds.size}건</span> 선택됨</span>
        <button class="card-delete-btn" id="adhoc-bulk-delete-btn">선택 삭제</button>
        <button class="btn-secondary" id="adhoc-bulk-clear-btn">선택 해제</button>
      </div>`;
    }

    return html;
  }

