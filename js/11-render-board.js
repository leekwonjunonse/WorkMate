/* ======================================================================
 * 11-render-board.js
 * 칸반 보드 탭의 컬럼/카드 목록 렌더링
 * ====================================================================== */

  function renderBoardContent() {
    // .board-container가 화면 높이에 맞춰 전체 보드 높이를 고정하고 바깥쪽
    // 스크롤을 막아준다(07-board-cards.css). 실제 스크롤은 각 컬럼 안쪽
    // (.board-column-cards, buildColumnInnerHtml)에서 독립적으로 일어난다.
    // Design Ref: board-card-view-mode. 카드 마크업 자체는 표준/간략 모드가
    // 동일하다 - 체크박스/완료·이동버튼 등 기존 이벤트 바인딩을 그대로 살려두고,
    // 이 클래스 하나로 CSS(07-board-cards.css)만 갈아끼워 밀도를 바꾼다.
    const compactClass = boardCardViewMode === 'compact' ? ' board-grid-compact' : '';
    let html = `<div class="board-container"><div class="board-grid${compactClass}">`;
    COLUMNS.forEach(col => {
      html += `<div class="board-col" data-col="${col}">${buildColumnInnerHtml(col)}</div>`;
    });
    html += `</div></div>`;
    return html;
  }

  // 컬럼 하나(헤더+카드 목록)만 그리는 HTML을 만든다. renderBoardContent()가
  // 전체 보드를 그릴 때도 이걸 컬럼마다 호출해서 쓰고, 드래그 앤 드롭/카드 이동
  // 처럼 특정 컬럼만 바뀌었을 때(refreshBoardColumns, 15-events-board.js)도
  // 같은 함수로 그 컬럼만 다시 그려서 - 전체 보드를 통째로 다시 그리지 않고도
  // 항상 완전히 같은 결과를 보장한다(중복 로직 없음).
  function buildColumnInnerHtml(col) {
    const query = searchQuery.trim().toLowerCase();
    const sortConfig = columnSortOrder[col] || { primary: 'date', dateSort: (col === '완료' ? 'desc' : 'asc'), titleSort: 'asc' };

    const colTasks = tasks
      .filter(t => t.status === col)
      .filter(t => currentFilter === '업무유형' || t.type === currentFilter)
      // 사내고객/사외고객/수시업무/정기업무 카테고리 빠른 필터(출처 기준). 업무유형
      // 드롭다운·검색어와는 독립적인 조건이라 AND로 함께 적용된다(다중 조건 필터링).
      .filter(t => !boardCategoryFilter || (t.source || 'board') === boardCategoryFilter)
      .filter(t => {
        if (quickStatFilter === 'active') return t.status !== '완료';
        if (quickStatFilter === 'overdue') return t.status !== '완료' && t.dueDate && daysDiff(t.dueDate) < 0;
        return true;
      })
      .filter(t => {
        if (!query) return true;
        return (t.title && t.title.toLowerCase().includes(query)) ||
               (t.notes && t.notes.toLowerCase().includes(query)) ||
               (t.type && t.type.toLowerCase().includes(query)) ||
               (t.customerName && t.customerName.toLowerCase().includes(query)) ||
               (t.assignee && t.assignee.toLowerCase().includes(query));
      })
      .sort((a, b) => {
        if (sortConfig.primary === 'priority') {
          const pCompare = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
          if (pCompare !== 0) return sortConfig.dateSort === 'asc' ? pCompare : -pCompare;
          if (!a.dueDate && !b.dueDate) return 0;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate);
        } else if (sortConfig.primary === 'title') {
          const titleCompare = (a.title || '').localeCompare(b.title || '', 'ko');
          if (titleCompare !== 0) {
            return sortConfig.titleSort === 'asc' ? titleCompare : -titleCompare;
          }
          if (!a.dueDate && !b.dueDate) return 0;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return sortConfig.dateSort === 'asc' ? a.dueDate.localeCompare(b.dueDate) : b.dueDate.localeCompare(a.dueDate);
        } else {
          let dateCompare = 0;
          if (!a.dueDate && !b.dueDate) dateCompare = 0;
          else if (!a.dueDate) dateCompare = 1;
          else if (!b.dueDate) dateCompare = -1;
          else dateCompare = a.dueDate.localeCompare(b.dueDate);

          if (dateCompare !== 0) {
            return sortConfig.dateSort === 'asc' ? dateCompare : -dateCompare;
          }
          return sortConfig.titleSort === 'asc'
            ? (a.title || '').localeCompare(b.title || '', 'ko')
            : (b.title || '').localeCompare(a.title || '', 'ko');
        }
      });

    const isDoneCol = col === '완료';
    const selectedInCol = colTasks.filter(t => selectedTaskIds.has(t.id)).length;
    columnAllIds[col] = colTasks.map(t => t.id);

    // 완료 컬럼처럼 카드가 아주 많이 쌓이는 컬럼에서도, 실제로 DOM에 그리는
    // 카드 수는 CARD_RENDER_BATCH개씩만 늘려간다(지연 렌더링). 정렬/개수/
    // 전체 선택은 항상 colTasks(전체 매칭 결과) 기준으로 정확하게 계산되고,
    // 화면에 실제로 그리는 목록(visibleTasks)만 잘려 있다.
    const visibleLimit = columnVisibleCount[col] || CARD_RENDER_BATCH;
    const visibleTasks = colTasks.slice(0, visibleLimit);
    const remainingCount = colTasks.length - visibleTasks.length;

    const dateLabel = `마감임박순 ${sortConfig.dateSort === 'asc' ? '↑' : '↓'}`;
    const titleLabel = `업무명 ${sortConfig.titleSort === 'asc' ? '↑' : '↓'}`;
    const priorityLabel = `우선순위 ${sortConfig.primary === 'priority' && sortConfig.dateSort === 'desc' ? '↓' : '↑'}`;

    const isDateActive = sortConfig.primary === 'date';
    const isTitleActive = sortConfig.primary === 'title';
    const isPriorityActive = sortConfig.primary === 'priority';

    // 드롭다운 토글 버튼 라벨 = 현재 선택된 정렬 기준의 라벨을 그대로 재사용
    // (예: "마감임박순 ↑") - 옵션 리스트에서 보여주는 라벨과 항상 일치한다.
    const activeSortLabel = isPriorityActive ? priorityLabel : isTitleActive ? titleLabel : dateLabel;
    const isSortMenuOpen = sortDropdownOpenCol === col;

    let html = `<div class="col-header">
        <div class="col-header-left">
          <span>${col}</span>
          <div class="sort-dropdown">
            <button type="button" class="sort-dropdown-toggle" data-col="${col}">
              <span class="sort-dropdown-label">${activeSortLabel}</span>
              <span class="tool-caret">${toolIcon('chevron', 10)}</span>
            </button>
            <div class="sort-dropdown-menu ${isSortMenuOpen ? '' : 'hidden'}">
              <button class="sort-option-btn priority-sort-btn ${isPriorityActive ? 'active' : ''}" data-col="${col}">${priorityLabel}</button>
              <button class="sort-option-btn date-sort-btn ${isDateActive ? 'active' : ''}" data-col="${col}">${dateLabel}</button>
              <button class="sort-option-btn title-sort-btn ${isTitleActive ? 'active' : ''}" data-col="${col}">${titleLabel}</button>
            </div>
          </div>
        </div>
        <span style="display:flex;align-items:center;gap:8px;">
          ${colTasks.length > 0 ? `<label class="col-select-all-wrap">
            <input type="checkbox" class="col-select-all-checkbox" data-col="${col}" ${selectedInCol > 0 && selectedInCol === colTasks.length ? 'checked' : ''}>
            전체 선택
          </label>` : ''}
          <span class="col-count">${colTasks.length}</span>
        </span>
      </div>`;

    // 헤더는 여기까지 - 이 아래는 컬럼별 독립 스크롤 영역(.board-column-cards)에
    // 담겨서, 카드가 아무리 늘어나도 위 헤더/정렬 버튼은 항상 제자리에 고정된다.
    html += `<div class="board-column-cards">`;

    if (colTasks.length === 0) {
      html += `<div class="empty-col">업무 없음</div>`;
    } else {
      visibleTasks.forEach(t => {
        const idx = COLUMNS.indexOf(t.status);
        const isReq = t.type === '영업요청';
        const isClaim = t.type === '고객요청';
        const priority = t.priority || '보통';
        const linkInfo = resolveLinkHref(t.link);
        // 정기업무 데이터에 원래부터 박혀있는 "[영업요청]"/"[고객요청]" 대괄호는
        // 바로 아래 태그 칩에 아이콘과 함께 다시 한번 표시되므로 중복이다.
        // 원본 데이터는 그대로 두고, 화면에 보여줄 때만 대괄호를 떼어내 제목을 간결하게 함.
        const displayTitle = (t.title || '').replace(/^\[(영업요청|고객요청)\]\s*/, '');
        const typeIcon = TYPE_ICONS[t.type] || TYPE_ICON_FALLBACK;
        const ddayInfo = dueDdayBadge(t);
        const nextCol = COLUMNS[idx + 1];
        // card-notes-summary(2026-08-07) - Gemini 호출 없이 규칙 기반으로
        // notes 핵심 문장만 뽑아 카드에 표시(06-domain-logic.js). notes가
        // 없거나 80자 미만이면 summarizeCardNotes가 원문/빈 문자열을 그대로
        // 돌려주므로, 여기서는 "표시할 내용이 있는지"만 판단한다.
        const notesSummary = t.notes ? summarizeCardNotes(t.notes) : '';
        html += `<div class="card ${dueClass(t)} ${isReq ? 'is-request' : ''} ${isClaim ? 'is-claim' : ''} ${selectedTaskIds.has(t.id) ? 'selected' : ''}" data-id="${t.id}" draggable="true">
          ${!isDoneCol
            ? `<button type="button" class="card-quick-done-btn" data-id="${t.id}" data-tooltip="바로 완료 처리">✓</button>`
            : ''}
          <div class="card-select-row">
            <div class="card-title-row">
              <label class="card-select-wrap" data-tooltip="체크하면 선택됩니다(여러 장 선택 후 일괄 작업 가능)">
                <input type="checkbox" class="card-select-checkbox" data-id="${t.id}" ${selectedTaskIds.has(t.id) ? 'checked' : ''}>
              </label>
              <div class="card-title">${escapeHtml(displayTitle)}</div>
            </div>
            <div class="card-body-indent">
              <div class="card-tags">
                <span class="tag ${isReq ? 'request-tag' : ''} ${isClaim ? 'claim-tag' : ''}">${typeIcon} ${escapeHtml(t.type)}</span>
                <span class="tag priority-${escapeHtml(priority)}">${priority === '긴급' ? '🔴' : priority === '낮음' ? '⚪' : '🟡'} ${escapeHtml(priority)}</span>
                ${t.assignee ? `<span class="tag assignee-tag" data-tooltip="담당자">👤 ${escapeHtml(t.assignee)}</span>` : ''}
                ${t.checklist && t.checklist.length ? `<span class="tag checklist-tag" data-tooltip="체크리스트 진행률">☑ ${t.checklist.filter(c => c.completed).length}/${t.checklist.length}</span>` : ''}
                ${t.customerName ? `<span class="tag customer-name-tag" data-tooltip="고객명">${escapeHtml(t.customerName)}</span>` : ''}
                ${t.customerType ? `<span class="tag customer-type-tag ${t.customerType}" data-tooltip="메일 발신 도메인 기준 자동 분류">${t.customerType === 'internal' ? '🏢 사내' : '🌐 사외'}</span>` : ''}
                ${t.link ? `<span class="tag link-tag" data-tooltip="${escapeHtml(t.link)}">${linkInfo ? `<a href="${escapeHtml(linkInfo.href)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${linkInfo.icon} ${linkInfo.label}</a>` : `🔗 ${escapeHtml(t.link)}`}</span>` : ''}
              </div>
              ${notesSummary ? `<div class="card-notes-summary" data-tooltip="상세 내용 요약(자동 생성, 규칙 기반 - AI 미사용)">📝 ${escapeHtml(notesSummary)}</div>` : ''}
              <div class="card-due-row">
                <span class="dday-chip ${ddayInfo.cls}" data-tooltip="${escapeHtml(dueLabel(t))}">${escapeHtml(ddayInfo.text)}</span>
                ${t.dueDate ? `<span class="card-due-date">${escapeHtml(t.dueDate)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="card-actions">
            <div class="move-btns">
              <button class="move-btn move-left" data-id="${t.id}" data-tooltip="이전 단계로" ${idx === 0 ? 'disabled' : ''}>←</button>
              ${isDoneCol ? '' : `<button class="move-btn move-right" data-id="${t.id}" data-tooltip="다음 단계로">→</button>`}
            </div>
          </div>
        </div>`;
      });
      if (remainingCount > 0) {
        html += `<button type="button" class="load-more-btn" data-col="${col}">더 보기 (${remainingCount}건 더)</button>`;
      }
    }

    html += `</div>`; // .board-column-cards 닫기

    return html;
  }
