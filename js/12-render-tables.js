/* ======================================================================
 * 12-render-tables.js
 * 정기업무 / 사내고객 / 사외고객 탭의 테이블 렌더링
 * ====================================================================== */

  function renderScheduleContent() {
    let html = '';

    const query = searchQuery.trim().toLowerCase();
    const filteredSchedule = monthlyTasks.filter(item => {
      if (!query) return true;
      return (item.title && item.title.toLowerCase().includes(query)) ||
             (item.detail && item.detail.toLowerCase().includes(query)) ||
             (item.category && item.category.toLowerCase().includes(query)) ||
             (item.link && item.link.toLowerCase().includes(query));
    });

    if (filteredSchedule.length === 0) {
      html += `<div class="empty-state">등록되거나 검색된 정기업무가 없습니다.</div>`;
      return html;
    }

    const pendingReqCount = requests.filter(r => r.status !== '반영완료').length;
    const allSchedChecked = filteredSchedule.length > 0 && filteredSchedule.every(item => selectedScheduleIds.has(item.id));
    // 겹침 방지 로직은 검색으로 가려진 항목까지 포함해서 "그 달 전체" 기준으로 계산해야 정확하므로
    // monthlyTasks 전체를 기준으로 계산한다.
    const dueDateMap = computeScheduleDueDates(scheduleMonth, monthlyTasks);

    html += `<div class="table-responsive"><table class="schedule-table"><thead><tr>
      <th style="width:32px;"><input type="checkbox" id="sched-select-all" ${allSchedChecked ? 'checked' : ''}></th>
      <th>일자</th><th>구분</th><th>업무명</th><th>관련링크</th><th></th>
    </tr></thead><tbody>`;

    filteredSchedule.forEach(item => {
      const dueDate = dueDateMap.get(item.id);
      const alreadyAdded = tasks.some(t => t.title === item.title && t.dueDate === dueDate);
      const schedLinkInfo = resolveLinkHref(item.link);
      html += `<tr class="${alreadyAdded ? 'already-added' : ''}" data-id="${item.id}">
        <td><input type="checkbox" class="sched-select-checkbox" data-id="${item.id}" ${selectedScheduleIds.has(item.id) ? 'checked' : ''}></td>
        <td><span class="day-badge">${String(item.day).padStart(2, '0')}</span></td>
        <td><span class="tag">${TYPE_ICONS[item.category] || TYPE_ICON_FALLBACK} ${escapeHtml(item.category)}</span></td>
        <td>
          <div>${escapeHtml(item.title)}</div>
          <div class="sched-detail">${escapeHtml(item.detail)}</div>
          ${item.isRequestStep ? `<div class="pending-note">미반영 사내고객 ${pendingReqCount}건 · <a href="#" class="jump-to-requests" style="color:inherit;">요청사항 보기 →</a></div>` : ''}
        </td>
        <td>${item.link ? `<span class="tag link-tag" data-tooltip="${escapeHtml(item.link)}">${schedLinkInfo ? `<a href="${escapeHtml(schedLinkInfo.href)}" target="_blank" rel="noopener">${schedLinkInfo.icon} ${schedLinkInfo.label}</a>` : `🔗 ${escapeHtml(item.link)}`}</span>` : '-'}</td>
        <td>
          <div class="row-btns">
            <button class="add-row-btn add-sched-to-board" data-id="${item.id}" ${alreadyAdded ? 'disabled' : ''}>${alreadyAdded ? '추가됨' : '보드추가'}</button>
            <button class="edit-row-btn edit-sched-btn" data-id="${item.id}">수정</button>
            <button class="del-row-btn del-sched-btn" data-id="${item.id}">삭제</button>
          </div>
        </td>
      </tr>`;
    });

    html += `</tbody></table></div>`;
    return html;
  }

  function renderRequestsContent() {
    let html = '';

    const query = searchQuery.trim().toLowerCase();
    const sorted = [...requests]
      .filter(r => {
        if (!query) return true;
        return (r.salesRep && r.salesRep.toLowerCase().includes(query)) ||
               (r.content && r.content.toLowerCase().includes(query)) ||
               (r.status && r.status.toLowerCase().includes(query));
      })
      .sort((a, b) => {
        const order = { '대기': 0, '처리중': 1, '반영완료': 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return (b.requestDate || '').localeCompare(a.requestDate || '');
      });

    if (sorted.length === 0) {
      html += `<div class="empty-state">등록되거나 검색된 사내고객이 없습니다.</div>`;
      return html;
    }

    const allReqChecked = sorted.length > 0 && sorted.every(r => selectedRequestIds.has(r.id));

    html += `<div class="table-responsive"><table class="request-table"><thead><tr>
      <th style="width:32px;"><input type="checkbox" id="req-select-all" ${allReqChecked ? 'checked' : ''}></th>
      <th>접수일</th><th>영업사원</th><th>요청내용</th><th>관련 링크</th><th>처리일</th><th>마감일</th><th>상태</th><th></th>
    </tr></thead><tbody>`;

    sorted.forEach(r => {
      const onBoard = !!r.boardTaskId && tasks.some(t => t.id === r.boardTaskId);
      const reqLinkInfo = resolveLinkHref(r.link);
      // 영업요청은 '완료'가 아니라 '반영완료'로 끝나므로, dueClass/dueDdayBadge가
      // 쓰는 task.status==='완료' 판정을 그대로 못 쓴다 - dueRowClass/dueDdayBadgeInfo
      // (06-domain-logic.js)에 완료 여부를 직접 넘겨 재사용한다.
      const reqDone = r.status === '반영완료';
      const reqDday = r.dueDate ? dueDdayBadgeInfo(r.dueDate, reqDone) : null;
      html += `<tr data-req-id="${r.id}" class="${dueRowClass(r.dueDate, reqDone)}">
        <td><input type="checkbox" class="req-select-checkbox" data-req-id="${r.id}" ${selectedRequestIds.has(r.id) ? 'checked' : ''}></td>
        <td>${escapeHtml(r.requestDate) || '-'}</td>
        <td class="cell-salesperson">${escapeHtml(r.salesRep) || '-'}</td>
        <td class="req-content">${escapeHtml(r.content)}</td>
        <td>${r.link ? `<span class="tag link-tag" data-tooltip="${escapeHtml(r.link)}">${reqLinkInfo ? `<a href="${escapeHtml(reqLinkInfo.href)}" target="_blank" rel="noopener">${reqLinkInfo.icon} ${reqLinkInfo.label}</a>` : `🔗 ${escapeHtml(r.link)}`}</span>` : '-'}</td>
        <td>${escapeHtml(r.processedDate) || '-'}</td>
        <td>${escapeHtml(r.dueDate) || '-'} ${reqDday ? `<span class="dday-chip ${reqDday.cls}">${escapeHtml(reqDday.text)}</span>` : ''}</td>
        <td>
          <select class="status-select st-${r.status}" data-req-id="${r.id}">
            ${REQ_STATUSES.map(s => `<option value="${s}" ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
        <td>
          <div class="row-btns">
            <button class="edit-row-btn edit-req-btn" data-req-id="${r.id}">수정</button>
            <button class="add-row-btn add-req-to-board-btn" data-req-id="${r.id}" ${onBoard ? 'disabled' : ''}>${onBoard ? '보드추가됨' : '보드에 추가'}</button>
            <button class="del-row-btn del-req-btn" data-req-id="${r.id}">삭제</button>
          </div>
        </td>
      </tr>`;
    });

    html += `</tbody></table></div>`;
    return html;
  }

  function renderClaimsContent() {
    let html = '';

    const query = searchQuery.trim().toLowerCase();
    const sorted = [...claims]
      .filter(c => {
        if (!query) return true;
        return (c.customer && c.customer.toLowerCase().includes(query)) ||
               (c.content && c.content.toLowerCase().includes(query)) ||
               (c.status && c.status.toLowerCase().includes(query));
      })
      .sort((a, b) => {
        const order = { '대기': 0, '처리중': 1, '반영완료': 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return (b.requestDate || '').localeCompare(a.requestDate || '');
      });

    if (sorted.length === 0) {
      html += `<div class="empty-state">등록되거나 검색된 사외고객이 없습니다.</div>`;
      return html;
    }

    const allClaimChecked = sorted.length > 0 && sorted.every(c => selectedClaimIds.has(c.id));

    html += `<div class="table-responsive"><table class="request-table"><thead><tr>
      <th style="width:32px;"><input type="checkbox" id="claim-select-all" ${allClaimChecked ? 'checked' : ''}></th>
      <th>접수일</th><th>고객/회사명</th><th>민원내용</th><th>관련 링크</th><th>처리일</th><th>마감일</th><th>상태</th><th></th>
    </tr></thead><tbody>`;

    sorted.forEach(c => {
      const onBoard = !!c.boardTaskId && tasks.some(t => t.id === c.boardTaskId);
      const claimLinkInfo = resolveLinkHref(c.link);
      const claimDone = c.status === '반영완료';
      const claimDday = c.dueDate ? dueDdayBadgeInfo(c.dueDate, claimDone) : null;
      html += `<tr data-claim-id="${c.id}" class="${dueRowClass(c.dueDate, claimDone)}">
        <td><input type="checkbox" class="claim-select-checkbox" data-claim-id="${c.id}" ${selectedClaimIds.has(c.id) ? 'checked' : ''}></td>
        <td>${escapeHtml(c.requestDate) || '-'}</td>
        <td class="cell-company">${escapeHtml(c.customer) || '-'}</td>
        <td class="req-content">${escapeHtml(c.content)}</td>
        <td>${c.link ? `<span class="tag link-tag" data-tooltip="${escapeHtml(c.link)}">${claimLinkInfo ? `<a href="${escapeHtml(claimLinkInfo.href)}" target="_blank" rel="noopener">${claimLinkInfo.icon} ${claimLinkInfo.label}</a>` : `🔗 ${escapeHtml(c.link)}`}</span>` : '-'}</td>
        <td>${escapeHtml(c.processedDate) || '-'}</td>
        <td>${escapeHtml(c.dueDate) || '-'} ${claimDday ? `<span class="dday-chip ${claimDday.cls}">${escapeHtml(claimDday.text)}</span>` : ''}</td>
        <td>
          <select class="status-select claim-status-select st-${c.status}" data-claim-id="${c.id}">
            ${REQ_STATUSES.map(s => `<option value="${s}" ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
        <td>
          <div class="row-btns">
            <button class="edit-row-btn edit-claim-btn" data-claim-id="${c.id}">수정</button>
            <button class="add-row-btn add-claim-to-board-btn" data-claim-id="${c.id}" ${onBoard ? 'disabled' : ''}>${onBoard ? '보드추가됨' : '보드에 추가'}</button>
            <button class="del-row-btn del-claim-btn" data-claim-id="${c.id}">삭제</button>
          </div>
        </td>
      </tr>`;
    });

    html += `</tbody></table></div>`;
    return html;
  }

  function renderAdhocContent() {
    let html = '';

    const query = searchQuery.trim().toLowerCase();
    const statusOrder = { '대기': 0, '진행중': 1, '검토대기': 2, '완료': 3 };
    const filtered = adhocTasks
      .filter(t => {
        if (!query) return true;
        return (t.title && t.title.toLowerCase().includes(query)) ||
               (t.notes && t.notes.toLowerCase().includes(query)) ||
               (t.type && t.type.toLowerCase().includes(query));
      })
      .sort((a, b) => {
        const order = (statusOrder[a.status] ?? 0) - (statusOrder[b.status] ?? 0);
        if (order !== 0) return order;
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate.localeCompare(b.dueDate);
      });

    if (filtered.length === 0) {
      html += `<div class="empty-state">등록되거나 검색된 수시업무가 없습니다.</div>`;
      return html;
    }

    const allAdhocChecked = filtered.length > 0 && filtered.every(t => selectedAdhocIds.has(t.id));

    html += `<div class="table-responsive"><table class="request-table"><thead><tr>
      <th style="width:32px;"><input type="checkbox" id="adhoc-select-all" ${allAdhocChecked ? 'checked' : ''}></th>
      <th>진행상태</th><th>업무명</th><th>업무유형</th><th>우선순위</th><th>마감일</th><th>관련링크</th><th></th>
    </tr></thead><tbody>`;

    filtered.forEach(t => {
      const priority = t.priority || '보통';
      const typeIcon = TYPE_ICONS[t.type] || TYPE_ICON_FALLBACK;
      const adhocLinkInfo = resolveLinkHref(t.link);
      const onBoard = !!t.boardTaskId && tasks.some(bt => bt.id === t.boardTaskId);
      const adhocDday = t.dueDate ? dueDdayBadge(t) : null;
      html += `<tr class="${dueClass(t)}" data-adhoc-id="${t.id}">
        <td><input type="checkbox" class="adhoc-select-checkbox" data-adhoc-id="${t.id}" ${selectedAdhocIds.has(t.id) ? 'checked' : ''}></td>
        <td>
          <select class="status-select adhoc-status-select st-${t.status}" data-adhoc-id="${t.id}">
            ${COLUMNS.map(c => `<option value="${c}" ${c === t.status ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </td>
        <td class="req-content">${escapeHtml(t.title)}</td>
        <td><span class="tag">${typeIcon} ${escapeHtml(t.type)}</span></td>
        <td><span class="tag priority-${escapeHtml(priority)}">${priority === '긴급' ? '🔴' : priority === '낮음' ? '⚪' : '🟡'} ${escapeHtml(priority)}</span></td>
        <td>${escapeHtml(t.dueDate) || '-'} ${adhocDday ? `<span class="dday-chip ${adhocDday.cls}">${escapeHtml(adhocDday.text)}</span>` : ''}</td>
        <td>${t.link ? `<span class="tag link-tag" data-tooltip="${escapeHtml(t.link)}">${adhocLinkInfo ? `<a href="${escapeHtml(adhocLinkInfo.href)}" target="_blank" rel="noopener">${adhocLinkInfo.icon} ${adhocLinkInfo.label}</a>` : `🔗 ${escapeHtml(t.link)}`}</span>` : '-'}</td>
        <td>
          <div class="row-btns">
            <button class="edit-row-btn edit-adhoc-btn" data-adhoc-id="${t.id}">수정</button>
            <button class="add-row-btn add-adhoc-to-board-btn" data-adhoc-id="${t.id}" ${onBoard ? 'disabled' : ''}>${onBoard ? '보드추가됨' : '보드에 추가'}</button>
            <button class="del-row-btn del-adhoc-btn" data-adhoc-id="${t.id}">삭제</button>
          </div>
        </td>
      </tr>`;
    });

    html += `</tbody></table></div>`;
    return html;
  }

