/* ======================================================================
 * 22-modal-claim.js
 * 사외고객 추가/수정 모달
 * ====================================================================== */

  function openClaimModal(claimId) {
    removeExistingModal();
    const claim = claims.find(c => c.id === claimId) || {
      id: '', title: '', requestDate: todayStr(), customer: '', assignee: '', processedDate: '', content: '', dueDate: todayStr(), status: '대기', link: '', checklist: []
    };
    const shouldExpandAccordion = (claim.status && claim.status !== '대기') || (claim.checklist && claim.checklist.length > 0);

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml(featureIcon('customer-request', 20), claim.id ? '사외고객 수정' : '사외고객 등록')}
        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label">업무명 <span class="field-required">*</span></label>
          </div>
          <input type="text" id="c-title" value="${escapeHtml(claim.title || '')}" placeholder="업무 제목을 입력하세요">
        </div>
        <div class="field-row">
          <div class="field-group">
            <label class="field-label">고객명</label>
            <input type="text" id="c-customer" value="${escapeHtml(claim.customer || '')}" placeholder="고객명 또는 회사명 입력">
          </div>
          <div class="field-group">
            <label class="field-label">담당자</label>
            <input type="text" id="c-assignee" value="${escapeHtml(claim.assignee || '')}" placeholder="담당자명 입력">
          </div>
        </div>
        <div class="field-row">
          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label">접수일</label>
              <button type="button" class="today-fill-btn" id="c-date-today">오늘</button>
            </div>
            <input type="date" id="c-date" value="${escapeHtml(claim.requestDate || todayStr())}">
          </div>
          <div class="field-group">
            <label class="field-label">마감일</label>
            <div class="due-chip-row" id="c-due-chip-row">
              <button type="button" class="due-chip" data-days="0">오늘</button>
              <button type="button" class="due-chip" data-days="3">+3일</button>
              <button type="button" class="due-chip" data-days="7">+7일</button>
              <button type="button" class="due-chip" data-days="30">+30일</button>
              <button type="button" class="due-chip due-chip-custom" data-days="custom">직접입력</button>
            </div>
            <input type="date" id="c-due" value="${escapeHtml(claim.dueDate || todayStr())}" class="hidden">
          </div>
        </div>
        <div class="field-group notes-section">
          <label class="field-label">민원 내용</label>
          <textarea id="c-content" placeholder="민원/요청 상세 내용">${escapeHtml(claim.content || '')}</textarea>
        </div>
        <details class="field-accordion" id="c-accordion" ${shouldExpandAccordion ? 'open' : ''}>
          <summary class="field-accordion-summary">
            <span class="field-accordion-icon">▾</span> 진행상태 · 체크리스트
          </summary>
          <div class="field-accordion-body">
            <div class="field-group">
              <label class="field-label">진행 상태</label>
              <select id="c-status">${REQ_STATUSES.map(s => `<option value="${s}" ${s === claim.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
            </div>
            <div class="field-group">
              <label class="field-label">체크리스트</label>
              ${checklistWidgetHtml('c')}
            </div>
          </div>
        </details>
        <div class="field-group">
          <label class="field-label">관련 링크 (URL, PC 폴더/파일 경로 또는 텍스트)</label>
          <input type="text" id="c-link" value="${escapeHtml(claim.link || '')}" placeholder="https://... 또는 D:\\폴더\\파일.xlsx / \\\\서버\\공유\\파일">
          ${linkToolsWidgetHtml('c-link')}
        </div>
        <div class="modal-actions">
          <div>${claim.id ? `<button type="button" class="btn-secondary danger-text" id="c-delete">삭제</button>` : ''}</div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="c-cancel">취소</button>
            <button type="button" class="btn-primary" id="c-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachAiSummarizeButtons(overlay);
    attachFileAttachHandlers(overlay);
    loadLinkedAttachmentIfAny(overlay, 'c-link', claim);

    const cChecklistItems = (claim.checklist || []).map(it => ({ ...it }));
    bindChecklistControls(overlay, 'c', cChecklistItems);
    bindDueChipRow(overlay, 'c');
    overlay.querySelector('#c-date-today').addEventListener('click', () => {
      overlay.querySelector('#c-date').value = todayStr();
    });

    overlay.querySelector('#c-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    if (claim.id) {
      overlay.querySelector('#c-delete').onclick = async () => {
        if (confirm('이 사외고객 항목을 삭제하시겠습니까?')) {
          claims = claims.filter(c => c.id !== claim.id);
          await saveClaims();
          closeModal(overlay);
          render();
          showToast('삭제되었습니다.');
        }
      };
    }

    overlay.querySelector('#c-save').onclick = async () => {
      const title = overlay.querySelector('#c-title').value.trim();
      if (!title) {
        showToast('업무명을 입력해주세요.');
        return;
      }
      const prevStatus = claim.status;
      claim.title = title;
      claim.assignee = overlay.querySelector('#c-assignee').value.trim();
      claim.requestDate = overlay.querySelector('#c-date').value;
      claim.customer = overlay.querySelector('#c-customer').value.trim();
      claim.dueDate = overlay.querySelector('#c-due').value;
      claim.status = overlay.querySelector('#c-status').value;
      claim.content = overlay.querySelector('#c-content').value.trim();
      claim.checklist = cChecklistItems;
      claim.link = overlay.querySelector('#c-link').value.trim();
      claim.fileHandleKey = (overlay._attachedFile && overlay._attachedFile.fileHandleKey) || null;
      if (claim.status === '반영완료' && prevStatus !== '반영완료') {
        // 이 수정 모달은(아래에서 보듯) 보드에 연결돼 있어도 그 카드 상태는
        // 건드리지 않으므로, syncLinkedTaskStatus 경로의 자동 기록을 기대할
        // 수 없다 - 여기서 직접 기록해야 이 저장 경로로 반영완료가 된 건이
        // 완료 이력에서 누락되지 않는다.
        if (!claim.processedDate) claim.processedDate = todayStr();
        logCompletion({ ...claim, completedAt: claim.processedDate, source: 'claim' });
      }

      if (claim.id) {
        const idx = claims.findIndex(c => c.id === claim.id);
        if (idx >= 0) claims[idx] = claim;
      } else {
        claim.id = uid('claim');
        claims.push(claim);
      }

      await saveClaims();

      // "보드에 추가"로 Work Board에도 카드가 만들어져 있다면(boardTaskId로
      // 연결됨), 그 카드의 내용도 함께 최신화한다(진행 상태는 건드리지 않음).
      if (claim.boardTaskId) {
        const linkedTask = tasks.find(t => t.id === claim.boardTaskId);
        if (linkedTask) {
          linkedTask.title = claim.title;
          linkedTask.assignee = claim.assignee;
          linkedTask.customerName = claim.customer;
          linkedTask.dueDate = claim.dueDate;
          linkedTask.link = claim.link;
          linkedTask.fileHandleKey = claim.fileHandleKey;
          linkedTask.notes = claim.content;
          await saveTasks();
        }
      }

      closeModal(overlay);
      render();
      showToast('저장되었습니다.');
    };
  }

