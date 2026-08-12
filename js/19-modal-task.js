/* ======================================================================
 * 19-modal-task.js
 * 업무 카드 추가/수정 모달
 *
 * - taskId가 있으면(기존 카드 수정): 예전과 동일하게 Work Board 카드 전용 폼.
 * - taskId가 없으면(새로 등록): "업무 형태"를 선택해서 사내고객/사외고객/
 *   수시업무 중 원하는 곳에 바로 등록할 수 있는 통합 폼.
 *   (화면에 보이는 이름만 바뀌었을 뿐, 내부 데이터 값은 그대로 '영업요청'/
 *   '고객요청'/'개인업무'를 사용함 - 기존 저장 데이터·연동 로직과 호환)
 *   사내고객·사외고객·수시업무 탭의 "+ 추가" 버튼도 이 통합 폼을 그대로 열되,
 *   그 탭에 맞는 업무 형태를 기본 선택값으로 지정해서 연다(폼 크기·구성 동일).
 *   Work Board("+ 새 Work Board 업무 추가")에서 이 셋 중 하나로 저장하면,
 *   원본 레코드(requests/claims/adhocTasks)와 Work Board 대기 컬럼 카드가
 *   함께 만들어지고 boardTaskId로 연결되어 상태가 서로 동기화된다(중복 저장
 *   아님 - 내용의 진실 공급원은 원본 레코드 하나뿐).
 *   정기업무는 데이터 모델이 근본적으로 달라(반복 템플릿) 이 통합 폼에서
 *   완전히 빠지고, 전용 모달(openScheduleModal, 20-modal-schedule.js)로 분리됨.
 * ====================================================================== */

  // ── 체크리스트 위젯 (2026-08-06 신규) - 업무추가/업무수정 모달 공용 ────────
  // items는 호출부가 소유한 배열 참조(클로저)를 그대로 넘겨받아 직접
  // mutate하고 다시 그린다 - 별도 상태 저장소를 두지 않아 저장 시점에
  // 이 배열을 그대로 task.checklist에 넣기만 하면 된다.
  function checklistItemRowHtml(item) {
    return `<li class="checklist-item" data-id="${item.id}">
      <label class="checklist-item-label">
        <input type="checkbox" class="checklist-checkbox" data-id="${item.id}" ${item.completed ? 'checked' : ''}>
        <span class="${item.completed ? 'checklist-done' : ''}">${escapeHtml(item.text)}</span>
      </label>
      <button type="button" class="checklist-remove-btn" data-id="${item.id}" data-tooltip="삭제">×</button>
    </li>`;
  }

  function checklistWidgetHtml(idPrefix) {
    return `
      <div class="checklist-add-row">
        <input type="text" id="${idPrefix}-checklist-input" placeholder="체크리스트 항목 입력 후 Enter 또는 추가">
        <button type="button" class="btn-secondary btn-sm" id="${idPrefix}-checklist-add-btn">추가</button>
      </div>
      <ul class="checklist-items" id="${idPrefix}-checklist-items"></ul>
    `;
  }

  function renderChecklistList(overlay, idPrefix, items) {
    const listEl = overlay.querySelector(`#${idPrefix}-checklist-items`);
    if (!listEl) return;
    listEl.innerHTML = items.length
      ? items.map(checklistItemRowHtml).join('')
      : `<li class="checklist-empty">아직 체크리스트 항목이 없습니다.</li>`;
  }

  function bindChecklistControls(overlay, idPrefix, items) {
    const inputEl = overlay.querySelector(`#${idPrefix}-checklist-input`);
    const addBtn = overlay.querySelector(`#${idPrefix}-checklist-add-btn`);
    const listEl = overlay.querySelector(`#${idPrefix}-checklist-items`);
    if (!inputEl || !addBtn || !listEl) return;

    const addItem = () => {
      const text = inputEl.value.trim();
      if (!text) return;
      items.push({ id: uid('chk'), text: sanitizePlainText(text), completed: false });
      inputEl.value = '';
      renderChecklistList(overlay, idPrefix, items);
      inputEl.focus();
    };

    addBtn.addEventListener('click', addItem);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addItem(); }
    });

    listEl.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('.checklist-remove-btn');
      if (!removeBtn) return;
      const idx = items.findIndex(it => it.id === removeBtn.dataset.id);
      if (idx >= 0) items.splice(idx, 1);
      renderChecklistList(overlay, idPrefix, items);
    });

    listEl.addEventListener('change', (e) => {
      const checkbox = e.target.closest('.checklist-checkbox');
      if (!checkbox) return;
      const item = items.find(it => it.id === checkbox.dataset.id);
      if (item) item.completed = checkbox.checked;
      renderChecklistList(overlay, idPrefix, items);
    });

    renderChecklistList(overlay, idPrefix, items);
  }

  function openTaskModal(taskId, presetFormType, prefill) {
    removeExistingModal();

    if (taskId) {
      openExistingTaskModal(taskId);
    } else {
      openNewItemModal(presetFormType || 'board', prefill);
    }
  }

  // ── 기존 업무 카드 수정 (변경 없음) ─────────────────────────────────
  function openExistingTaskModal(taskId) {
    const task = tasks.find(t => t.id === taskId) || {
      id: '', title: '', type: types[0] || '기타', priority: '보통', receiptDate: todayStr(), processedDate: '', dueDate: todayStr(), notes: '', link: '', status: '대기'
    };
    // 우선순위·진행상태·체크리스트가 아코디언 뒤로 접혔을 때 기존에 이미
    // 눈여겨볼 값(기본값이 아닌 우선순위/상태, 또는 체크리스트 항목)이 있으면
    // 열어서 보여준다 - 접었더니 정작 중요한 기존 데이터를 놓치는 상황 방지.
    const shouldExpandAccordion = (task.priority && task.priority !== '보통')
      || (task.status && task.status !== '대기')
      || (task.checklist && task.checklist.length > 0);

    // 카드가 실제로 어느 원본 테이블(requests/claims/adhocTasks)에 연결돼
    // 있는지(task.source)를 라벨로 보여주기 위한 매핑 - 2026-08-12 이전에는
    // 이 라벨과 다른 카테고리 버튼을 잠가서 아예 못 바꾸게 했었다("표시만
    // 바뀌고 원본은 그대로"라는 불일치를 피하기 위함). 이제는
    // convertTaskSourceCategory(06-domain-logic.js)가 저장 시점에 원본
    // 레코드 자체를 다른 배열로 옮기므로 더 이상 잠글 필요가 없다 - 버튼은
    // 항상 활성 상태이고, 실제 전환은 #m-save에서 처리한다(아래 참고).
    const LOCKED_SOURCE_CATEGORY = { request: '사내고객', claim: '사외고객', adhoc: '일반업무' };
    const lockedCategory = LOCKED_SOURCE_CATEGORY[task.source];
    // 정기업무(schedule)만 여전히 진짜로 잠긴다 - 정기업무는 이 세 카테고리와
    // 완전히 다른 데이터모델(monthlyTasks)이라 전환 대상이 아니다.
    const CATEGORY_TO_SOURCE = { '사내고객': 'request', '사외고객': 'claim', '일반업무': 'adhoc' };

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml(featureIcon('board', 20), '업무 수정')}
        <div class="field-group">
          <label class="field-label">업무 형태</label>
          <div class="form-type-toggle" id="m-formtype-group">
            ${task.source === 'schedule' ? `
            <button type="button" class="form-type-btn" data-category="정기업무">${featureIcon('schedule')} 정기업무</button>
            ` : `
            <button type="button" class="form-type-btn" data-category="사내고객">${featureIcon('sales-request')} 사내고객</button>
            <button type="button" class="form-type-btn" data-category="사외고객">${featureIcon('customer-request')} 사외고객</button>
            <button type="button" class="form-type-btn" data-category="일반업무">${featureIcon('adhoc')} 수시업무</button>
            `}
          </div>
        </div>
        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label">업무명 <span class="field-required">*</span></label>
          </div>
          <input type="text" id="m-title" value="${escapeHtml(task.title)}" placeholder="업무 제목을 입력하세요">
        </div>
        <input type="hidden" id="m-type" value="${escapeHtml(task.type)}">
        <div class="field-row">
          <div class="field-group">
            <label class="field-label">고객명</label>
            <input type="text" id="m-target" value="${escapeHtml(task.customerName || '')}" placeholder="고객명 또는 회사명 입력">
          </div>
          <div class="field-group">
            <label class="field-label">담당자</label>
            <input type="text" id="m-assignee" value="${escapeHtml(task.assignee || '')}" placeholder="담당자명 입력">
          </div>
        </div>
        <div class="field-row">
          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label">접수일</label>
              <button type="button" class="today-fill-btn" id="m-receipt-today">오늘</button>
            </div>
            <input type="date" id="m-receipt" value="${escapeHtml(task.receiptDate || '')}">
          </div>
          <div class="field-group">
            <label class="field-label">마감일</label>
            <div class="due-chip-row" id="m-due-chip-row">
              <button type="button" class="due-chip" data-days="0">오늘</button>
              <button type="button" class="due-chip" data-days="3">+3일</button>
              <button type="button" class="due-chip" data-days="7">+7일</button>
              <button type="button" class="due-chip" data-days="30">+30일</button>
              <button type="button" class="due-chip due-chip-custom" data-days="custom">직접입력</button>
            </div>
            <input type="date" id="m-due" value="${escapeHtml(task.dueDate || todayStr())}" class="hidden">
          </div>
        </div>
        ${(task.mailUrl || task.mailFrom) ? `<div class="field-group">
          <label class="field-label">연동된 메일 ${task.customerType ? `<span class="tag customer-type-tag ${task.customerType}" style="margin-left:4px;">${task.customerType === 'internal' ? '🏢 사내고객' : '🌐 사외고객'}</span>` : ''}</label>
          <div class="mail-badge" id="m-mail-badge" data-tooltip="클릭하면 원본 메일을 엽니다">
            <span class="mail-badge-icon">📧</span>
            <span class="mail-badge-text">${escapeHtml(task.mailFrom || '원본 메일 열기')}</span>
          </div>
          ${(() => {
            // Design Ref: docs/02-design/features/email-thread-link.design.md FR-04
            const parentTask = task.parentTaskId ? tasks.find(t => t.id === task.parentTaskId) : null;
            if (!parentTask) return '';
            return `<button type="button" class="mail-badge" id="m-parent-task-badge" style="cursor:pointer; border:none; margin-top:6px;" data-tooltip="클릭하면 상위 업무로 이동합니다(저장하지 않은 수정 내용은 사라집니다)">
              <span class="mail-badge-icon">🔗</span>
              <span class="mail-badge-text">상위 업무: ${escapeHtml(parentTask.title)}</span>
            </button>`;
          })()}
        </div>` : ''}
        <div class="field-group notes-section">
          <label class="field-label">상세 메모</label>
          <textarea id="m-notes" placeholder="상세 내용을 입력하세요">${escapeHtml(task.notes || '')}</textarea>
        </div>
        <details class="field-accordion" id="m-accordion" ${shouldExpandAccordion ? 'open' : ''}>
          <summary class="field-accordion-summary">
            <span class="field-accordion-icon">▾</span> 우선순위 · 진행상태 · 체크리스트
          </summary>
          <div class="field-accordion-body">
            <div class="field-row">
              <div class="field-group">
                <label class="field-label">우선순위</label>
                <select id="m-priority">${PRIORITIES.map(p => `<option value="${p}" ${p === (task.priority || '보통') ? 'selected' : ''}>${p}</option>`).join('')}</select>
              </div>
              <div class="field-group">
                <label class="field-label">진행 상태</label>
                <select id="m-status">${COLUMNS.map(c => `<option value="${c}" ${c === task.status ? 'selected' : ''}>${c}</option>`).join('')}</select>
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">체크리스트</label>
              ${checklistWidgetHtml('m')}
            </div>
          </div>
        </details>
        <div class="field-group">
          <label class="field-label">관련 링크 (URL, PC 폴더/파일 경로 또는 텍스트)</label>
          <input type="text" id="m-link" value="${escapeHtml(task.link || '')}" placeholder="https://... 또는 D:\\폴더\\파일.xlsx / \\\\서버\\공유\\파일">
          ${linkToolsWidgetHtml('m-link')}
        </div>
        <div class="modal-actions">
          <div>${task.id ? `<button type="button" class="btn-secondary danger-text" id="m-delete">삭제</button>` : ''}${task.id && qrShareEnabled ? `<button type="button" class="btn-secondary" id="m-qr-share">📱 QR로 공유</button>` : ''}</div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="m-cancel">취소</button>
            <button type="button" class="btn-primary" id="m-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachAiSummarizeButtons(overlay);
    attachFileAttachHandlers(overlay);
    loadLinkedAttachmentIfAny(overlay, 'm-link', task);

    // 기존 체크리스트를 복제해서 편집 - 취소하면 원본 task.checklist는 그대로
    // 남고, 저장을 눌러야만 이 배열이 task.checklist에 반영된다.
    const checklistItems = (task.checklist || []).map(it => ({ ...it }));
    bindChecklistControls(overlay, 'm', checklistItems);

    // 업무 형태 토글은 두 가지 서로 다른 역할을 한다:
    // ① source가 없는 순수 보드 카드 - "업무 구분"(#m-type) 값을 빠르게
    //    지정하는 프리셋일 뿐(2026-08-06), 배열 이동과 무관. 클릭하면
    //    mTypeSelect.value에 라벨 문자열을 그대로 채운다(기존 동작 그대로).
    // ② source가 있는(사내고객/사외고객/수시업무) 카드 - 2026-08-12부터
    //    실제 카테고리 전환(원본 레코드를 다른 배열로 옮김)에 쓰인다.
    //    mTypeSelect(=task.type, 업무구분 세부값)는 절대 건드리지 않고,
    //    별도 상태 selectedSourceCategory만 바꾼다 - 실제 전환은
    //    #m-save에서 convertTaskSourceCategory(06-domain-logic.js) 호출로
    //    처리하고, "취소"를 누르면 아무 일도 일어나지 않는다(다른 필드와
    //    동일하게 저장 시점에만 반영).
    const mFormTypeGroup = overlay.querySelector('#m-formtype-group');
    const mTypeSelect = overlay.querySelector('#m-type');
    let selectedSourceCategory = task.source; // 'request'|'claim'|'adhoc'|'schedule'|undefined
    const highlightFormTypeButton = () => {
      mFormTypeGroup.querySelectorAll('.form-type-btn').forEach(btn => {
        const isActive = task.source === 'schedule'
          ? true
          : lockedCategory
            ? CATEGORY_TO_SOURCE[btn.dataset.category] === selectedSourceCategory
            : btn.dataset.category === mTypeSelect.value;
        btn.classList.toggle('active', isActive);
      });
    };
    // 정기업무 연동 카드는 버튼이 "정기업무" 하나뿐이라 클릭해도 고를 다른
    // 대안이 없다 - 클릭 리스너를 걸어두면 원본 정기업무 항목의 세부
    // 업무구분(예: "월정산")이 저장 시 문자열 그대로 "정기업무"로 덮어써져
    // 통계(요약 도넛차트 등)의 카테고리 구분이 뭉개지므로, 아예 클릭으로
    // 값이 바뀌지 않게 한다(단순 상태 표시 배지로만 동작).
    if (task.source === 'schedule') {
      // 클릭 리스너 없음 - 배지로만 표시
    } else if (lockedCategory) {
      mFormTypeGroup.querySelectorAll('.form-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          selectedSourceCategory = CATEGORY_TO_SOURCE[btn.dataset.category];
          highlightFormTypeButton();
        });
      });
    } else {
      mFormTypeGroup.querySelectorAll('.form-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          mTypeSelect.value = btn.dataset.category;
          highlightFormTypeButton();
        });
      });
    }
    highlightFormTypeButton();

    // ── 마감일 퀵칩(2026-08-07 업무수정 모달 재설계) ─────────────────────
    // 업무추가 모달과 동일한 칩 UI(bindDueChipRow, 05-modal-base.js 공용 헬퍼).
    bindDueChipRow(overlay, 'm');
    // 접수일도 마감일 퀵칩처럼 매번 날짜 피커를 열지 않고 한 번의 클릭으로
    // 채울 수 있게 "오늘" 버튼을 둔다(대부분의 접수일이 당일이므로).
    overlay.querySelector('#m-receipt-today').addEventListener('click', () => {
      overlay.querySelector('#m-receipt').value = todayStr();
    });

    const mMailBadge = overlay.querySelector('#m-mail-badge');
    if (mMailBadge) mMailBadge.addEventListener('click', () => openMailDeepLink(task.mailUrl));

    const mParentTaskBadge = overlay.querySelector('#m-parent-task-badge');
    if (mParentTaskBadge) {
      mParentTaskBadge.addEventListener('click', () => {
        closeModal(overlay);
        openTaskModal(task.parentTaskId);
      });
    }

    overlay.querySelector('#m-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    if (task.id) {
      overlay.querySelector('#m-delete').onclick = async () => {
        if (confirm('이 업무를 삭제하시겠습니까?')) {
          tasks = tasks.filter(t => t.id !== task.id);
          selectedTaskIds.delete(task.id);
          await saveTasks();
          closeModal(overlay);
          render();
          showToast('삭제되었습니다.');
        }
      };
    }

    const mQrShareBtn = overlay.querySelector('#m-qr-share');
    if (mQrShareBtn) {
      // 저장 여부와 무관하게, 지금 이 폼에 입력돼 있는 값 그대로 공유한다
      // (저장 버튼을 누르기 전 값도 그대로 반영 - task 원본이 아니라 폼을 읽음).
      mQrShareBtn.onclick = () => {
        openQrShareModal({
          title: overlay.querySelector('#m-title').value.trim(),
          type: overlay.querySelector('#m-type').value,
          priority: overlay.querySelector('#m-priority').value,
          customerName: overlay.querySelector('#m-target').value.trim(),
          assignee: overlay.querySelector('#m-assignee').value.trim(),
          receiptDate: overlay.querySelector('#m-receipt').value,
          dueDate: overlay.querySelector('#m-due').value,
          processedDate: task.processedDate || '',
          status: overlay.querySelector('#m-status').value,
          notes: overlay.querySelector('#m-notes').value.trim(),
          checklist: checklistItems,
          link: overlay.querySelector('#m-link').value.trim(),
          customerType: task.customerType || ''
        });
      };
    }

    overlay.querySelector('#m-save').onclick = async () => {
      const title = overlay.querySelector('#m-title').value.trim();
      if (!title) {
        showToast('업무명을 입력해주세요.');
        return;
      }
      const newStatus = overlay.querySelector('#m-status').value;
      const wasCompleted = task.status === '완료';
      const isNewlyCompleted = newStatus === '완료' && !wasCompleted;
      const statusChanged = task.status !== newStatus;

      task.title = title;
      task.type = overlay.querySelector('#m-type').value;
      task.priority = overlay.querySelector('#m-priority').value;
      task.customerName = overlay.querySelector('#m-target').value.trim();
      task.assignee = overlay.querySelector('#m-assignee').value.trim();
      task.receiptDate = overlay.querySelector('#m-receipt').value;
      task.dueDate = overlay.querySelector('#m-due').value;
      task.status = newStatus;
      task.link = overlay.querySelector('#m-link').value.trim();
      task.fileHandleKey = (overlay._attachedFile && overlay._attachedFile.fileHandleKey) || null;
      task.notes = overlay.querySelector('#m-notes').value.trim();
      task.checklist = checklistItems;

      // Design Ref: 2026-08-12 "사내고객/사외고객/수시업무 상호 전환" - source가
      // 있던 카드에서 카테고리 버튼으로 다른 카테고리를 고른 경우, 원본
      // 레코드를 실제로 다른 배열로 옮긴다. "취소"를 누르면 이 블록 자체가
      // 실행되지 않으므로 원본 배열은 전혀 건드려지지 않는다.
      if (lockedCategory && selectedSourceCategory && selectedSourceCategory !== task.source) {
        const oldSource = task.source;
        const convertResult = await convertTaskSourceCategory(task, selectedSourceCategory);
        if (!convertResult.ok) {
          showToast('원본 항목을 찾을 수 없습니다(이미 보관되었을 수 있습니다) - 보관함에서 복원 후 다시 시도해주세요.');
          return;
        }
        const SAVE_BY_SOURCE = { request: saveRequests, claim: saveClaims, adhoc: saveAdhocTasks };
        await Promise.all([SAVE_BY_SOURCE[oldSource](), SAVE_BY_SOURCE[selectedSourceCategory]()]);
      }

      if (isNewlyCompleted) {
        if (!task.processedDate) task.processedDate = todayStr();
        task.completedAt = todayStr();
        logCompletion(task);
      } else if (task.status === '완료' && !task.completedAt) {
        if (!task.processedDate) task.processedDate = todayStr();
        task.completedAt = todayStr();
        logCompletion(task);
      } else if (wasCompleted && task.status !== '완료') {
        // 완료 상태에서 다른 상태로 되돌린 경우 - 더 이상 유효하지 않은 완료
        // 시점 정보를 지운다(2026-08-04 점검).
        task.completedAt = '';
      }

      // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-05
      if (statusChanged) await syncSourceRecordStatus(task);

      if (task.id) {
        const idx = tasks.findIndex(t => t.id === task.id);
        if (idx >= 0) tasks[idx] = task;
      } else {
        task.id = uid();
        tasks.push(task);
      }

      const ok = await saveTasks();
      closeModal(overlay);
      render();
      if (isNewlyCompleted) triggerCompletionStamp([task.id]);
      if (ok) showToast('저장되었습니다.');
    };
  }

  // ── 새로 등록: 업무 형태(영업요청/고객요청/개인업무)를 골라서
  //    바로 그 탭에 등록하는 통합 폼 ──────────────────────────────────
  // (내부 값은 기존 데이터·연동 로직과의 호환을 위해 그대로 두고, 화면에
  //  보이는 아이콘·제목·라벨만 새 이름(사내고객/사외고객/수시업무)으로 표시)
  // 2026-08-08: 정기업무는 openScheduleModal(js/20-modal-schedule.js)로
  // 완전히 분리됐다 - 데이터 모델이 근본적으로 달라(반복 템플릿, 상태·마감일
  // 없음) 이 통합 폼(Work Board 카드와 연동/상태 동기화가 전제인 구조)에
  // 억지로 맞추지 않는다.
  const FORM_TYPE_ICON = {
    'board': featureIcon('board', 20),
    '개인업무': featureIcon('adhoc', 20),
    '영업요청': featureIcon('sales-request', 20),
    '고객요청': featureIcon('customer-request', 20)
  };

  function openNewItemModal(presetFormType, prefill) {
    // "+ 새 Work Board 업무 추가" 버튼/메일 컬럼 드롭처럼 Work Board에서 시작한
    // 경우(presetFormType이 'board') - 모달 안에서 "업무 형태"를 다른 탭 종류
    // (사내고객/사외고객/수시업무)로 바꿔 저장해도, 사용자가 원래 있던 화면인
    // Work Board에 그대로 남는다(2026-08-06 사용자 요청 - 저장 후 화면이 다른
    // 탭으로 튀는 게 아니라, 저장 전 있던 자리를 지킨다). 2026-08-08부터는
    // 이 경우 Work Board 대기 컬럼에도 연결된 카드가 함께 생겨서, 굳이 다른
    // 탭으로 안 옮겨가도 방금 등록한 게 바로 눈에 보인다.
    const openedFromBoard = presetFormType === 'board';

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box new-item-modal-box">
        ${modalHeaderHtml(FORM_TYPE_ICON[presetFormType] || featureIcon('board', 20), '업무추가')}
        <div class="field-group">
          <label class="field-label">업무 형태</label>
          <div class="form-type-toggle" id="nt-formtype-group">
            <button type="button" class="form-type-btn" data-type="영업요청">${featureIcon('sales-request')} 사내고객</button>
            <button type="button" class="form-type-btn" data-type="고객요청">${featureIcon('customer-request')} 사외고객</button>
            <button type="button" class="form-type-btn" data-type="개인업무">${featureIcon('adhoc')} 수시업무</button>
          </div>
        </div>

        <div class="field-group hidden" id="nt-customertype-group">
          <button type="button" class="mail-badge hidden" id="nt-parent-task-badge" style="cursor:pointer; border:none;" data-tooltip="클릭하면 상위 업무로 이동합니다(현재 작성 중인 내용은 저장되지 않습니다)">
            <span class="mail-badge-icon">🔗</span>
            <span class="mail-badge-text" id="nt-parent-task-badge-text"></span>
          </button>
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label">업무명 <span class="field-required">*</span></label>
            <button type="button" class="ai-title-btn hidden" id="nt-ai-title-btn">🤖 AI가 제목 제안</button>
          </div>
          <input type="text" id="nt-name" placeholder="업무 제목을 입력하세요">
          <span class="ai-loading-indicator hidden" id="nt-ai-loading">🤖 AI가 메일 내용을 분석해 업무명·상세메모·마감일을 보완하는 중...</span>
        </div>

        <div class="field-group hidden" id="nt-category-group">
          <label class="field-label">업무 구분</label>
          <select id="nt-category">${types.map(t => `<option value="${t}">${t}</option>`).join('')}</select>
        </div>

        <div class="field-row">
          <div class="field-group hidden" id="nt-target-group">
            <label class="field-label" id="nt-target-label">사내고객명</label>
            <input type="text" id="nt-target" placeholder="성명 입력">
          </div>

          <div class="field-group" id="nt-assignee-group">
            <label class="field-label">담당자</label>
            <input type="text" id="nt-assignee" placeholder="담당자명 입력">
          </div>
        </div>

        <div class="field-row" id="nt-row-dates">
          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label">접수일</label>
              <button type="button" class="today-fill-btn" id="nt-receipt-today">오늘</button>
            </div>
            <input type="date" id="nt-receipt" value="${todayStr()}">
          </div>
          <div class="field-group">
            <label class="field-label">마감일</label>
            <div class="due-chip-row" id="nt-due-chip-row">
              <button type="button" class="due-chip" data-days="0">오늘</button>
              <button type="button" class="due-chip" data-days="3">+3일</button>
              <button type="button" class="due-chip" data-days="7">+7일</button>
              <button type="button" class="due-chip" data-days="30">+30일</button>
              <button type="button" class="due-chip due-chip-custom" data-days="custom">직접입력</button>
            </div>
            <input type="date" id="nt-due" value="${todayStr()}" class="hidden">
          </div>
        </div>

        <div class="field-group notes-section">
          <label class="field-label" id="nt-content-label">상세 메모</label>
          <textarea id="nt-content" placeholder="상세 내용을 입력하세요"></textarea>
        </div>

        <details class="field-accordion">
          <summary class="field-accordion-summary">
            <span class="field-accordion-icon">▾</span> 체크리스트 · 링크 · 파일
            <span class="field-accordion-hint">선택 항목</span>
          </summary>
          <div class="field-accordion-body">
            <div class="field-group" id="nt-checklist-group">
              <label class="field-label">체크리스트</label>
              ${checklistWidgetHtml('nt')}
            </div>

            <div class="field-group">
              <label class="field-label">관련 링크 (URL, PC 폴더/파일 경로 또는 텍스트)</label>
              <input type="text" id="nt-link" placeholder="https://... 또는 D:\\폴더\\파일.xlsx / \\\\서버\\공유\\파일">
              ${linkToolsWidgetHtml('nt-link')}
            </div>
          </div>
        </details>

        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="nt-cancel">취소</button>
            <button type="button" class="btn-primary" id="nt-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachAiSummarizeButtons(overlay);
    attachFileAttachHandlers(overlay);

    const checklistItems = [];
    bindChecklistControls(overlay, 'nt', checklistItems);

    // 접수일은 기본값이 이미 오늘이지만(위 value="${todayStr()}"), AI가 메일
    // 내용을 분석해 다른 날짜로 보완하거나 사용자가 실수로 바꾼 경우 한 번의
    // 클릭으로 되돌릴 수 있게 마감일 퀵칩과 짝을 맞춘 "오늘" 버튼을 둔다.
    overlay.querySelector('#nt-receipt-today').addEventListener('click', () => {
      overlay.querySelector('#nt-receipt').value = todayStr();
    });

    // ── 업무명 AI 제안(2026-08-07 모달 재설계) ──────────────────────────
    // 상세 메모를 먼저 쓰면 그 내용에서 첫 문장을 뽑아 업무명 칸에 제안한다.
    // Gemini 요약 파이프라인(28-ai-summary.js)은 이미 "폼 전체 요약"이라는
    // 다른 목적의 고정 스키마를 쓰고 있어 그대로 재사용하면 스키마가 꼬이므로,
    // 여기서는 API 키 유무와 무관하게 항상 동작하는 가벼운 로컬 휴리스틱으로
    // 처리한다(첫 줄/첫 문장을 24자 내외로 다듬음).
    const ntNameInput = overlay.querySelector('#nt-name');
    const ntContentInput = overlay.querySelector('#nt-content');
    const aiTitleBtn = overlay.querySelector('#nt-ai-title-btn');
    const updateAiTitleBtnVisibility = () => {
      const contentLen = ntContentInput.value.trim().length;
      const nameEmpty = ntNameInput.value.trim() === '';
      aiTitleBtn.classList.toggle('hidden', !(contentLen >= 8 && nameEmpty));
    };
    ntContentInput.addEventListener('input', updateAiTitleBtnVisibility);
    ntNameInput.addEventListener('input', updateAiTitleBtnVisibility);
    aiTitleBtn.addEventListener('click', () => {
      const content = ntContentInput.value.trim();
      if (!content) return;
      const firstLine = content.split(/\n+/)[0].split(/(?<=[.!?다요])\s/)[0].trim();
      const suggested = firstLine.length > 24 ? firstLine.slice(0, 24) + '…' : firstLine;
      ntNameInput.value = suggested;
      updateAiTitleBtnVisibility();
      ntNameInput.focus();
    });
    updateAiTitleBtnVisibility();

    // ── 마감일 퀵칩(2026-08-07 모달 재설계) ──────────────────────────────
    // "처리일" 입력칸을 없앤 대신, 마감일을 매번 날짜 피커로 고르지 않아도
    // 되도록 업무 형태별 추천값을 칩으로 바로 고를 수 있게 한다("직접입력"을
    // 누르면 기존처럼 날짜 피커가 나타남).
    const DUE_SUGGESTION_BY_FORMTYPE = { '영업요청': 3, '고객요청': 3, '개인업무': 7, 'board': 7 };
    const dueDateInput = overlay.querySelector('#nt-due');
    const dueChipRow = overlay.querySelector('#nt-due-chip-row');
    const setDueChipActive = (daysKey) => {
      dueChipRow.querySelectorAll('.due-chip').forEach(chip => {
        chip.classList.toggle('active', chip.dataset.days === String(daysKey));
      });
    };
    const applyDueDate = (days) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      dueDateInput.value = d.toISOString().slice(0, 10);
    };
    // AI 백그라운드 보완(29-email-attach.js enhanceCardWithAiSummaryIfAvailable)이
    // 마감일을 조용히 채워줄 수 있어, 그 갱신을 놓치지 않도록 dueDateInput의
    // value가 바뀌면 "직접입력" 칩을 활성화하고 날짜 피커를 보여준다(숨겨진
    // 채로 값만 바뀌어 사용자가 못 보는 상황 방지).
    dueDateInput.addEventListener('change', () => {
      setDueChipActive('custom');
      dueDateInput.classList.remove('hidden');
    });
    dueChipRow.querySelectorAll('.due-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        if (chip.dataset.days === 'custom') {
          setDueChipActive('custom');
          dueDateInput.classList.remove('hidden');
          dueDateInput.focus();
        } else {
          setDueChipActive(chip.dataset.days);
          dueDateInput.classList.add('hidden');
          applyDueDate(parseInt(chip.dataset.days, 10));
        }
      });
    });

    // ── 탭(업무 형태) 간 상태 완전 분리 ──────────────────────────────────
    // 사내고객/사외고객/수시업무는 이 모달 하나 안에서 "업무 형태" 토글로만
    // 전환되고 실제 입력 필드(#nt-*)는 그대로 재사용되다 보니, 예전엔 탭을
    // 바꿔도 값이 리셋되지 않아 A탭에 입력하던 내용이 B탭에도 그대로 남는
    // 상태 오염이 있었다(2026-08-10 점검). 탭별 입력값을 독립된 버킷에 각각
    // 기억해뒀다가, 그 탭으로 다시 돌아오면 원래 입력하던 내용을 그대로
    // 복원한다 - 다른 탭 값이 섞여 보이거나 저장되는 일이 없다.
    // (예외: AI 요약/제목 제안처럼 진행 중에 탭을 전환하면 그 응답은 여전히
    // 지금 눈에 보이는 탭에 반영된다 - 흔치 않은 경합 상황이라 별도 처리 없음.)
    const perTypeState = {};
    let activeFormType = null;

    const captureFormTypeState = () => {
      const activeChip = dueChipRow.querySelector('.due-chip.active');
      return {
        name: overlay.querySelector('#nt-name').value,
        target: overlay.querySelector('#nt-target').value,
        assignee: overlay.querySelector('#nt-assignee').value,
        category: overlay.querySelector('#nt-category').value,
        receiptDate: overlay.querySelector('#nt-receipt').value,
        dueDate: dueDateInput.value,
        dueChipKey: activeChip ? activeChip.dataset.days : 'custom',
        content: overlay.querySelector('#nt-content').value,
        link: overlay.querySelector('#nt-link').value,
        checklistItems: checklistItems.map(it => ({ ...it })),
        attachedFile: overlay._attachedFile ? { ...overlay._attachedFile } : null
      };
    };

    // 그 탭을 처음 열 때만 쓰는 빈 기본값. 담당자는 예전과 동일하게 이
    // 브라우저에서 마지막으로 저장했던 이름을 기억해뒀다가 채워준다(로그인
    // 개념이 없는 공용 PC 환경이라 "로그인 사용자 자동 지정" 대신 쓰는 방식).
    const buildFreshFormTypeState = (type) => {
      const days = DUE_SUGGESTION_BY_FORMTYPE[type] ?? 7;
      const d = new Date();
      d.setDate(d.getDate() + days);
      return {
        name: '',
        target: '',
        assignee: localStorage.getItem('wb_lastAssigneeName') || '',
        category: NEW_ITEM_DEFAULT_CATEGORY[type] || (types[0] || ''),
        receiptDate: todayStr(),
        dueDate: d.toISOString().slice(0, 10),
        dueChipKey: days,
        content: '',
        link: '',
        checklistItems: [],
        attachedFile: null
      };
    };

    const applyFormTypeState = (state) => {
      overlay.querySelector('#nt-name').value = state.name;
      overlay.querySelector('#nt-target').value = state.target;
      overlay.querySelector('#nt-assignee').value = state.assignee;
      const categorySelect = overlay.querySelector('#nt-category');
      if (categorySelect) categorySelect.value = state.category;
      overlay.querySelector('#nt-receipt').value = state.receiptDate;
      dueDateInput.value = state.dueDate;
      if (state.dueChipKey === 'custom') {
        setDueChipActive('custom');
        dueDateInput.classList.remove('hidden');
      } else {
        setDueChipActive(state.dueChipKey);
        dueDateInput.classList.add('hidden');
      }
      overlay.querySelector('#nt-content').value = state.content;
      const linkInput = overlay.querySelector('#nt-link');
      linkInput.value = state.link;

      checklistItems.length = 0;
      state.checklistItems.forEach(it => checklistItems.push({ ...it }));
      renderChecklistList(overlay, 'nt', checklistItems);

      const attachStatusEl = overlay.querySelector('#nt-link-attach-status');
      if (state.attachedFile) {
        overlay._attachedFile = { ...state.attachedFile };
        renderAttachStatus(overlay, 'nt-link', overlay._attachedFile);
      } else {
        delete overlay._attachedFile;
        if (attachStatusEl) { attachStatusEl.classList.add('hidden'); attachStatusEl.innerHTML = ''; }
      }

      updateAiTitleBtnVisibility();
      updateLinkAiStatusBadge(linkInput);
      autoResizeTextarea(overlay.querySelector('#nt-content'));
    };

    // 메일 배지 - 메일 드롭으로 열린 경우(customerType/mailUrl/senderEmail 중
    // 하나라도 있음)에만 노출한다. 평소 수동 등록 폼에는 안 보임. "고객 구분"은
    // 예전엔 여기 별도 2지선다 토글이 있었으나, 2026-08-06 사용자 요청으로
    // "업무 형태" 토글의 사내고객/사외고객 버튼을 그대로 재사용해 표시하도록
    // 통합했다(아래 formTypeGroup 관련 코드 참고).
    let currentCustomerType = (prefill && prefill.customerType) || null;
    const currentMailUrl = (prefill && prefill.mailUrl) || '';
    const hasMailContext = !!(prefill && (prefill.customerType || prefill.mailUrl || prefill.senderEmail));
    if (hasMailContext) {
      if (!currentCustomerType) currentCustomerType = 'external';

      // Design Ref: docs/02-design/features/email-thread-link.design.md FR-04 —
      // 답장 메일의 In-Reply-To/References가 이미 등록된 카드와 일치해서 자동
      // 연결된 경우에만 노출. 클릭하면 지금 작성 중인 내용은 저장하지 않고
      // 바로 상위 카드의 수정 모달로 이동한다(title에 이미 안내됨).
      if (prefill.parentTaskId) {
        overlay.querySelector('#nt-customertype-group').classList.remove('hidden');
        const parentBadge = overlay.querySelector('#nt-parent-task-badge');
        overlay.querySelector('#nt-parent-task-badge-text').textContent = `상위 업무: ${prefill.parentTaskTitle || ''}`;
        parentBadge.classList.remove('hidden');
        parentBadge.addEventListener('click', () => {
          closeModal(overlay);
          openTaskModal(prefill.parentTaskId);
        });
      }
    }

    const formTypeGroup = overlay.querySelector('#nt-formtype-group');
    let currentFormType = presetFormType;

    const selectFormType = (type) => {
      // 지금까지 보고 있던 탭의 입력값을 그 탭의 버킷에 저장해두고(다음에
      // 돌아왔을 때 복원할 수 있도록), 전환할 탭의 버킷을 DOM에 반영한다.
      if (activeFormType && activeFormType !== type) {
        perTypeState[activeFormType] = captureFormTypeState();
      }
      if (!perTypeState[type]) perTypeState[type] = buildFreshFormTypeState(type);
      activeFormType = type;
      currentFormType = type;
      applyFormTypeState(perTypeState[type]);

      formTypeGroup.querySelectorAll('.form-type-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === type);
      });
      updateNewItemFormVisibility(overlay, type);
      updateModalHeader(overlay, FORM_TYPE_ICON[type] || featureIcon('board', 20), (prefill && prefill.status) ? `업무추가 → ${prefill.status}` : '업무추가');
    };

    // 메일에서 자동 판별된 고객 구분(사내/사외)을 "업무 형태" 토글의 사내고객/
    // 사외고객 버튼 하이라이트로 그대로 보여준다. 이 두 버튼을 누르면(아직
    // formType이 'board'인 동안은) 정식 selectFormType() 대신 currentCustomerType과
    // 하이라이트만 바꾼다 - 그래야 메일을 Work Board 컬럼에 드롭하면 항상 보드
    // 카드로 저장되는 기존 규칙이 깨지지 않는다(email-drop-board-card-not-list,
    // 2026-08-06). 수시업무 버튼은 지금처럼 진짜 다른 탭으로 재분류할
    // 때 쓰는 것이라 그대로 selectFormType()을 태우고, 사용자가 그 중 하나를
    // 눌러 이미 'board'를 벗어난 뒤에는 사내고객/사외고객 버튼도 원래대로 완전한
    // 형태 전환으로 동작한다.
    const CUSTOMER_TYPE_TO_FORM_TYPE = { internal: '영업요청', external: '고객요청' };
    const highlightCustomerTypeButton = () => {
      const targetType = CUSTOMER_TYPE_TO_FORM_TYPE[currentCustomerType];
      formTypeGroup.querySelectorAll('.form-type-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === targetType);
      });
    };

    formTypeGroup.querySelectorAll('.form-type-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.type;
        if (hasMailContext && currentFormType === 'board' && (type === '영업요청' || type === '고객요청')) {
          currentCustomerType = type === '영업요청' ? 'internal' : 'external';
          highlightCustomerTypeButton();
          return;
        }
        selectFormType(type);
      });
    });

    // prefill(메일 드롭 등)로 미리 채워둘 값은 DOM에 직접 쓰지 않고, 처음 여는
    // 탭의 버킷에 얹어둔다 - 그래야 이 탭을 벗어났다가 돌아와도 값이 유지된다.
    perTypeState[presetFormType] = buildFreshFormTypeState(presetFormType);
    if (prefill) {
      if (prefill.title) perTypeState[presetFormType].name = prefill.title;
      if (prefill.notes) perTypeState[presetFormType].content = prefill.notes;
      // 상호 감지 결과는 board(Work Board 카드)와 고객요청(사외고객)에만 채운다 -
      // 영업요청(사내고객)의 "고객명"은 실제로는 담당 직원 성명 필드라
      // 회사명을 채우면 오히려 틀린 값이 된다.
      if (prefill.customerName && (presetFormType === 'board' || presetFormType === '고객요청')) {
        perTypeState[presetFormType].target = prefill.customerName;
      }
    }
    selectFormType(presetFormType);
    if (hasMailContext && currentFormType === 'board') highlightCustomerTypeButton();

    overlay.querySelector('#nt-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    overlay.querySelector('#nt-save').onclick = async () => {
      const formType = currentFormType;
      const name = overlay.querySelector('#nt-name').value.trim();
      const target = overlay.querySelector('#nt-target').value.trim();
      const assignee = overlay.querySelector('#nt-assignee').value.trim();
      const content = overlay.querySelector('#nt-content').value.trim();
      const link = overlay.querySelector('#nt-link').value.trim();
      const fileHandleKey = (overlay._attachedFile && overlay._attachedFile.fileHandleKey) || null;

      if (!name) {
        showToast('업무명을 입력해주세요.');
        return;
      }
      // 다음에 모달을 열 때 담당자 칸을 자동으로 채워주기 위해 기억해둔다
      // (2026-08-07 모달 재설계 - 담당자 자동완성).
      if (assignee) localStorage.setItem('wb_lastAssigneeName', assignee);
      // 사내고객명/고객·회사명은 사내고객·사외고객 요청을 실제로 식별하는 값이라
      // (예전엔 이 값이 곧 업무명이었음) 계속 필수로 둔다. 수시업무는 선택.
      if ((formType === '영업요청' || formType === '고객요청') && !target) {
        showToast(formType === '영업요청' ? '사내고객명을 입력해주세요.' : '고객/회사명을 입력해주세요.');
        return;
      }

      if (formType === 'board') {
        // 업무 구분(#nt-category)은 2026-08-06부터 board 모달에도 노출되므로
        // 그 선택값을 그대로 쓴다(이전엔 필드 자체가 숨겨져 있어 무조건
        // "기타"로 고정 저장됐음). 우선순위/진행상태 선택 줄은 이 빠른 등록
        // 폼에 없어 기본값("보통")으로 채운다. 상태(status)는 메일을 드롭한
        // 컬럼이 있었다면 그 컬럼, 없으면 '대기'. 나중에 카드를 열어 "수정"하면
        // 그때 자유롭게 바꿀 수 있다.
        const newTask = {
          id: uid(),
          title: name,
          type: overlay.querySelector('#nt-category').value,
          priority: '보통',
          receiptDate: overlay.querySelector('#nt-receipt').value,
          processedDate: '', // 2026-08-07: 생성 모달에서 처리일 입력칸 제거 - 완료 처리 시 자동 기록됨
          dueDate: overlay.querySelector('#nt-due').value,
          status: (prefill && prefill.status) || '대기',
          link,
          fileHandleKey,
          notes: content,
          checklist: checklistItems,
          customerName: target || undefined,
          assignee: assignee || undefined,
          customerType: currentCustomerType || undefined,
          mailUrl: currentMailUrl || undefined,
          mailFrom: (prefill && prefill.senderEmail) || undefined,
          mailMessageId: (prefill && prefill.mailMessageId) || undefined,
          parentTaskId: (prefill && prefill.parentTaskId) || undefined
        };
        if (newTask.status === '완료') {
          if (!newTask.processedDate) newTask.processedDate = todayStr();
          newTask.completedAt = todayStr();
          logCompletion(newTask);
        }
        tasks.push(newTask);
        await saveTasks();
        closeModal(overlay);
        currentTab = 'board';
        render();
        showToast('Work Board에 등록되었습니다.');
        return;
      }

      // Work Board(+ 새 Work Board 업무 추가)에서 시작해 사내고객/사외고객/수시업무로
      // 저장하는 경우, 원본 레코드(requests/claims/adhocTasks)와는 별개로 Work
      // Board 대기 컬럼에도 "연결된" 카드를 함께 만든다. 각 탭의 "보드에 추가"
      // 버튼(17/18/18b-events-*.js)이 기존에 쓰던 것과 완전히 같은 패턴(source +
      // boardTaskId로 서로 참조)이라, 내용은 원본 레코드가 유일한 진실 공급원으로
      // 남고 상태만 서로 동기화된다(syncSourceRecordStatus/syncLinkedTaskStatus,
      // 06-domain-logic.js) - 같은 내용이 두 곳에 따로 저장되어 어긋나는 게 아니다.
      const receiptDate = overlay.querySelector('#nt-receipt').value;
      const dueDate = overlay.querySelector('#nt-due').value;
      const category = overlay.querySelector('#nt-category').value;

      // buildLinkedBoardTask(06-domain-logic.js, 2026-08-12 공용화)를 이 폼의
      // 지역 변수로 호출하기 위한 얇은 래퍼 - 캘린더 빠른 추가(08-calendar.js)
      // 도 같은 공용 함수를 쓴다.
      function makeLinkedBoardTask(sourceTag) {
        return buildLinkedBoardTask({
          title: name,
          type: category,
          receiptDate,
          dueDate,
          link,
          fileHandleKey,
          notes: content,
          assignee,
          checklist: checklistItems,
          source: sourceTag
        });
      }

      if (formType === '영업요청' || formType === '고객요청') {
        // title/category는 2026-08-06 필드 통일 작업으로 새로 생긴 필드 -
        // requests/claims에는 원래 이 2개가 없었다(salesRep/customer가
        // 사실상 유일한 식별 정보였음). 기존 "수정" 모달(openRequestModal/
        // openClaimModal)은 아직 이 필드들을 안 보여준다(사용자 확인 - 추후
        // 별도 작업).
        const record = {
          id: uid(formType === '영업요청' ? 'req' : 'claim'),
          title: name,
          category,
          requestDate: receiptDate,
          processedDate: '', // 2026-08-07: 생성 모달에서 처리일 입력칸 제거 - 완료 처리 시 자동 기록됨
          dueDate,
          status: '대기',
          content,
          link,
          fileHandleKey,
          assignee: assignee || undefined,
          checklist: checklistItems
        };
        const saveJobs = [];
        if (formType === '영업요청') {
          record.salesRep = target;
          requests.push(record);
          saveJobs.push(saveRequests());
          if (!openedFromBoard) currentTab = 'requests';
        } else {
          record.customer = target;
          claims.push(record);
          saveJobs.push(saveClaims());
          if (!openedFromBoard) currentTab = 'claims';
        }
        if (openedFromBoard) {
          const linkedTask = makeLinkedBoardTask(formType === '영업요청' ? 'request' : 'claim');
          tasks.push(linkedTask);
          record.boardTaskId = linkedTask.id;
          saveJobs.push(saveTasks());
        }
        await Promise.all(saveJobs);
        closeModal(overlay);
        render();
        showToast(`${formType}으로 등록되었습니다.` + (openedFromBoard ? ' Work Board 대기 컬럼에도 추가됐습니다.' : ''));
        return;
      }

      // 개인업무 -> 수시업무(adhocTasks)로 등록
      // 업무 구분(#nt-category)은 상세 항목별로 다른 필드로 노출되므로 그 값을
      // 그대로 type에 쓴다. customerName(고객/회사명)은 2026-08-06 필드 통일
      // 작업으로 새로 생긴 선택 필드 - 수시업무엔 원래 고객 개념이 없어 비워둬도
      // 되고, 채워도 그만인 부가 정보로만 저장한다. 04h-sync-adhoc.js의
      // customer_name 매핑과 이름을 맞춰야 서버 동기화 시 값이 유지된다.
      // 우선순위/진행상태 선택 줄은 여전히 없어서 기본값(우선순위 "보통"/상태
      // "대기")으로 채우고, 나중에 항목을 열어 "수정"하면 그때 자유롭게 바꿀 수 있다.
      const newAdhocTask = {
        id: uid('adhoc'),
        title: name,
        type: category,
        customerName: target || undefined,
        assignee: assignee || undefined,
        checklist: checklistItems,
        priority: '보통',
        receiptDate,
        processedDate: '', // 2026-08-07: 생성 모달에서 처리일 입력칸 제거 - 완료 처리 시 자동 기록됨
        dueDate,
        status: '대기',
        link,
        fileHandleKey,
        notes: content
      };
      if (newAdhocTask.status === '완료') {
        if (!newAdhocTask.processedDate) newAdhocTask.processedDate = todayStr();
        newAdhocTask.completedAt = todayStr();
        logCompletion(newAdhocTask);
      }
      adhocTasks.push(newAdhocTask);
      const adhocSaveJobs = [saveAdhocTasks()];
      if (openedFromBoard) {
        const linkedTask = makeLinkedBoardTask('adhoc');
        tasks.push(linkedTask);
        newAdhocTask.boardTaskId = linkedTask.id;
        adhocSaveJobs.push(saveTasks());
      }
      await Promise.all(adhocSaveJobs);
      closeModal(overlay);
      if (!openedFromBoard) currentTab = 'adhoc';
      render();
      showToast('수시업무로 등록되었습니다.' + (openedFromBoard ? ' Work Board 대기 컬럼에도 추가됐습니다.' : ''));
    };
  }

  // ── 수시업무 항목 수정 (기존 업무 카드 수정과 동일한 구조, adhocTasks 대상) ──
  function openAdhocEditModal(taskId) {
    removeExistingModal();
    const task = adhocTasks.find(t => t.id === taskId) || {
      id: '', title: '', type: types[0] || '기타', priority: '보통', receiptDate: todayStr(), processedDate: '', dueDate: todayStr(), notes: '', link: '', status: '대기'
    };

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml(featureIcon('adhoc', 20), '수시업무 수정')}
        <div class="field-group">
          <label class="field-label">업무명</label>
          <input type="text" id="am-title" value="${escapeHtml(task.title)}" placeholder="업무 제목을 입력하세요">
        </div>
        <div class="field-row">
          <div class="field-group">
            <label class="field-label">고객명</label>
            <input type="text" id="am-target" value="${escapeHtml(task.customerName || '')}" placeholder="고객명 또는 회사명 입력">
          </div>
          <div class="field-group">
            <label class="field-label">담당자</label>
            <input type="text" id="am-assignee" value="${escapeHtml(task.assignee || '')}" placeholder="담당자명 입력">
          </div>
        </div>
        <div class="field-row">
          <div class="field-group">
            <label class="field-label">접수일</label>
            <input type="date" id="am-receipt" value="${escapeHtml(task.receiptDate || '')}">
          </div>
          <div class="field-group">
            <label class="field-label">마감일</label>
            <div class="due-chip-row" id="am-due-chip-row">
              <button type="button" class="due-chip" data-days="0">오늘</button>
              <button type="button" class="due-chip" data-days="3">+3일</button>
              <button type="button" class="due-chip" data-days="7">+7일</button>
              <button type="button" class="due-chip" data-days="30">+30일</button>
              <button type="button" class="due-chip due-chip-custom" data-days="custom">직접입력</button>
            </div>
            <input type="date" id="am-due" value="${escapeHtml(task.dueDate || todayStr())}" class="hidden">
          </div>
        </div>
        <div class="field-group notes-section">
          <label class="field-label">상세 메모</label>
          <textarea id="am-notes" placeholder="상세 내용을 입력하세요">${escapeHtml(task.notes || '')}</textarea>
        </div>
        <details class="field-accordion" id="am-accordion" ${(task.priority && task.priority !== '보통') || (task.status && task.status !== '대기') || (task.checklist && task.checklist.length > 0) ? 'open' : ''}>
          <summary class="field-accordion-summary">
            <span class="field-accordion-icon">▾</span> 우선순위 · 진행상태 · 체크리스트
          </summary>
          <div class="field-accordion-body">
            <div class="field-row">
              <div class="field-group">
                <label class="field-label">우선순위</label>
                <select id="am-priority">${PRIORITIES.map(p => `<option value="${p}" ${p === (task.priority || '보통') ? 'selected' : ''}>${p}</option>`).join('')}</select>
              </div>
              <div class="field-group">
                <label class="field-label">진행 상태</label>
                <select id="am-status">${COLUMNS.map(c => `<option value="${c}" ${c === task.status ? 'selected' : ''}>${c}</option>`).join('')}</select>
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">체크리스트</label>
              ${checklistWidgetHtml('am')}
            </div>
          </div>
        </details>
        <div class="field-group">
          <label class="field-label">관련 링크 (URL, PC 폴더/파일 경로 또는 텍스트)</label>
          <input type="text" id="am-link" value="${escapeHtml(task.link || '')}" placeholder="https://... 또는 D:\\폴더\\파일.xlsx / \\\\서버\\공유\\파일">
          ${linkToolsWidgetHtml('am-link')}
        </div>
        <div class="modal-actions">
          <div>${task.id ? `<button type="button" class="btn-secondary danger-text" id="am-delete">삭제</button>` : ''}</div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="am-cancel">취소</button>
            <button type="button" class="btn-primary" id="am-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachAiSummarizeButtons(overlay);
    attachFileAttachHandlers(overlay);
    loadLinkedAttachmentIfAny(overlay, 'am-link', task);

    const amChecklistItems = (task.checklist || []).map(it => ({ ...it }));
    bindChecklistControls(overlay, 'am', amChecklistItems);
    bindDueChipRow(overlay, 'am');

    overlay.querySelector('#am-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    if (task.id) {
      overlay.querySelector('#am-delete').onclick = async () => {
        if (confirm('이 수시업무를 삭제하시겠습니까?')) {
          adhocTasks = adhocTasks.filter(t => t.id !== task.id);
          selectedAdhocIds.delete(task.id);
          await saveAdhocTasks();
          closeModal(overlay);
          render();
          showToast('삭제되었습니다.');
        }
      };
    }

    overlay.querySelector('#am-save').onclick = async () => {
      const title = overlay.querySelector('#am-title').value.trim();
      if (!title) {
        showToast('업무명을 입력해주세요.');
        return;
      }
      const newStatus = overlay.querySelector('#am-status').value;
      const wasCompleted = task.status === '완료';
      const isNewlyCompleted = newStatus === '완료' && !wasCompleted;

      task.title = title;
      task.priority = overlay.querySelector('#am-priority').value;
      task.assignee = overlay.querySelector('#am-assignee').value.trim();
      task.customerName = overlay.querySelector('#am-target').value.trim();
      task.receiptDate = overlay.querySelector('#am-receipt').value;
      task.dueDate = overlay.querySelector('#am-due').value;
      task.status = newStatus;
      task.link = overlay.querySelector('#am-link').value.trim();
      task.fileHandleKey = (overlay._attachedFile && overlay._attachedFile.fileHandleKey) || null;
      task.notes = overlay.querySelector('#am-notes').value.trim();
      task.checklist = amChecklistItems;

      if (isNewlyCompleted) {
        if (!task.processedDate) task.processedDate = todayStr();
        task.completedAt = todayStr();
        logCompletion(task);
      } else if (task.status === '완료' && !task.completedAt) {
        if (!task.processedDate) task.processedDate = todayStr();
        task.completedAt = todayStr();
        logCompletion(task);
      } else if (wasCompleted && task.status !== '완료') {
        task.completedAt = '';
      }

      if (task.id) {
        const idx = adhocTasks.findIndex(t => t.id === task.id);
        if (idx >= 0) adhocTasks[idx] = task;
      } else {
        task.id = uid('adhoc');
        adhocTasks.push(task);
      }

      await saveAdhocTasks();

      // "보드에 추가"로 Work Board에도 카드가 만들어져 있다면(boardTaskId로
      // 연결됨), 그 카드의 내용도 함께 최신화한다. 단, 카드의 진행 상태(status)는
      // 칸반보드에서 독립적으로 관리되는 값이라 여기서는 건드리지 않는다.
      if (task.boardTaskId) {
        const linkedTask = tasks.find(t => t.id === task.boardTaskId);
        if (linkedTask) {
          linkedTask.title = task.title;
          linkedTask.type = task.type;
          linkedTask.priority = task.priority;
          linkedTask.dueDate = task.dueDate;
          linkedTask.link = task.link;
          linkedTask.fileHandleKey = task.fileHandleKey;
          linkedTask.notes = task.notes;
          await saveTasks();
        }
      }

      closeModal(overlay);
      render();
      showToast('저장되었습니다.');
    };
  }

  // 업무 형태별로 "업무 구분"(#nt-category) select를 그 탭에서 처음 열 때
  // 기본으로 선택해 보여줄 값(2026-08-06 사용자 요청). 실제 적용은
  // buildFreshFormTypeState()에서 그 탭의 버킷을 처음 만들 때 한 번만
  // 이루어지고(2026-08-10 탭 상태 분리 리팩토링), 이후 사용자가 다른 값으로
  // 바꾸면 탭을 오갈 때마다 되돌아가지 않고 그대로 유지된다. 이 값들이 실제
  // 옵션으로 존재하도록 js/04-storage.js의 loadTypes()에서 없으면 채워 넣는다.
  const NEW_ITEM_DEFAULT_CATEGORY = {
    '영업요청': '사내고객',
    '고객요청': '사외고객',
    '개인업무': '일반업무',
    'board': '사외고객'
  };

  // 선택된 업무 형태에 따라 라벨/필드 표시를 바꾼다.
  // Design Ref: 2026-08-06 사용자 요청 - 사내고객/사외고객/정기업무/수시업무
  // 4개 "업무추가" 폼의 필드 순서·위치를 통일(업무명 → 업무구분 →
  // Row4(형태별 필드) → 접수일/처리일/마감일 → 상세내용). '업무명'은 더 이상
  // 형태에 따라 "영업사원"/"고객·회사명"으로 라벨이 바뀌지 않고 항상 고정
  // 라벨이며, 그 대상 이름은 별도 Row4 필드(#nt-target)로 분리했다. 이
  // 통일 작업은 'board'(Work Board "+ 새 업무 추가"/메일 드롭)에는 적용하지
  // 않기로 확인됐었으나, 2026-08-06 사용자가 이미지로 "업무 구분" 필드를
  // board 모달에도 노출해달라고 요청해 이제 board도 다른 4개 폼과 동일하게
  // 업무 구분을 보여준다(저장 시 실제 값도 반영 - 아래 #nt-save 핸들러 참고).
  function updateNewItemFormVisibility(overlay, formType) {
    const $ = (sel) => overlay.querySelector(sel);
    const contentLabel = $('#nt-content-label');
    const targetGroup = $('#nt-target-group');
    const targetLabel = $('#nt-target-label');
    const targetInput = $('#nt-target');

    // board(Work Board 카드)는 2026-08-06 아웃룩 메일 상호 자동 채움 기능 추가로
    // "고객명" 필드가 새로 생겼다(그 전에는 board 카드에 고객명 개념 자체가 없었음).
    const showTarget = formType === '영업요청' || formType === '고객요청' || formType === '개인업무' || formType === 'board';
    targetGroup.classList.toggle('hidden', !showTarget);
    // 2026-08-06 사용자 요청 - 영업요청은 "사내고객명", 고객요청/개인업무는
    // "고객/회사명"으로 서로 다르게 부르던 라벨을 셋 다 "고객명"으로 통일.
    if (formType === '영업요청') {
      targetLabel.textContent = '고객명';
      targetInput.placeholder = '성명 입력';
    } else {
      // 고객요청과 개인업무(수시업무 - 실제 고객이 없는 개인 업무라 선택
      // 입력 필드로만 둠, 2026-08-06 사용자 확인)와 board 모두 같은 라벨 사용.
      targetLabel.textContent = '고객명';
      targetInput.placeholder = '고객명 또는 회사명 입력';
    }

    if (formType === '영업요청') contentLabel.textContent = '요청 내용';
    else if (formType === '고객요청') contentLabel.textContent = '민원 내용';
    else contentLabel.textContent = '상세 메모';
  }
