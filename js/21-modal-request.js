/* ======================================================================
 * 21-modal-request.js
 * 사내고객 추가/수정 모달
 * ====================================================================== */

  function openRequestModal(reqId) {
    removeExistingModal();
    const req = requests.find(r => r.id === reqId) || {
      id: '', title: '', requestDate: todayStr(), salesRep: '', assignee: '', processedDate: '', content: '', dueDate: todayStr(), status: '대기', link: '', checklist: []
    };
    const shouldExpandAccordion = (req.status && req.status !== '대기') || (req.checklist && req.checklist.length > 0);

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml(featureIcon('sales-request', 20), req.id ? '사내고객 수정' : '사내고객 등록')}
        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label">업무명 <span class="field-required">*</span></label>
          </div>
          <input type="text" id="r-title" value="${escapeHtml(req.title || '')}" placeholder="업무 제목을 입력하세요">
        </div>
        <div class="field-row">
          <div class="field-group">
            <label class="field-label">고객명</label>
            <input type="text" id="r-rep" value="${escapeHtml(req.salesRep || '')}" placeholder="성명 입력">
          </div>
          <div class="field-group">
            <label class="field-label">담당자</label>
            <input type="text" id="r-assignee" value="${escapeHtml(req.assignee || '')}" placeholder="담당자명 입력">
          </div>
        </div>
        <div class="field-row">
          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label">접수일</label>
              <button type="button" class="today-fill-btn" id="r-date-today">오늘</button>
            </div>
            <input type="date" id="r-date" value="${escapeHtml(req.requestDate || todayStr())}">
          </div>
          <div class="field-group">
            <label class="field-label">마감일</label>
            <div class="due-chip-row" id="r-due-chip-row">
              <button type="button" class="due-chip" data-days="0">오늘</button>
              <button type="button" class="due-chip" data-days="3">+3일</button>
              <button type="button" class="due-chip" data-days="7">+7일</button>
              <button type="button" class="due-chip" data-days="30">+30일</button>
              <button type="button" class="due-chip due-chip-custom" data-days="custom">직접입력</button>
            </div>
            <input type="date" id="r-due" value="${escapeHtml(req.dueDate || todayStr())}" class="hidden">
          </div>
        </div>
        <div class="field-group notes-section">
          <label class="field-label">요청 내용</label>
          <textarea id="r-content" placeholder="요청사항 상세 내용">${escapeHtml(req.content || '')}</textarea>
        </div>
        <details class="field-accordion" id="r-accordion" ${shouldExpandAccordion ? 'open' : ''}>
          <summary class="field-accordion-summary">
            <span class="field-accordion-icon">▾</span> 진행상태 · 체크리스트
          </summary>
          <div class="field-accordion-body">
            <div class="field-group">
              <label class="field-label">진행 상태</label>
              <select id="r-status">${REQ_STATUSES.map(s => `<option value="${s}" ${s === req.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
            </div>
            <div class="field-group">
              <label class="field-label">체크리스트</label>
              ${checklistWidgetHtml('r')}
            </div>
          </div>
        </details>
        <div class="field-group">
          <label class="field-label">관련 링크 (URL, PC 폴더/파일 경로 또는 텍스트)</label>
          <input type="text" id="r-link" value="${escapeHtml(req.link || '')}" placeholder="https://... 또는 D:\\폴더\\파일.xlsx / \\\\서버\\공유\\파일">
          ${linkToolsWidgetHtml('r-link')}
        </div>
        <div class="modal-actions">
          <div>${req.id ? `<button type="button" class="btn-secondary danger-text" id="r-delete">삭제</button>` : ''}</div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="r-cancel">취소</button>
            <button type="button" class="btn-primary" id="r-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachAiSummarizeButtons(overlay);
    attachFileAttachHandlers(overlay);
    loadLinkedAttachmentIfAny(overlay, 'r-link', req);

    const rChecklistItems = (req.checklist || []).map(it => ({ ...it }));
    bindChecklistControls(overlay, 'r', rChecklistItems);
    bindDueChipRow(overlay, 'r');
    overlay.querySelector('#r-date-today').addEventListener('click', () => {
      overlay.querySelector('#r-date').value = todayStr();
    });

    overlay.querySelector('#r-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    if (req.id) {
      overlay.querySelector('#r-delete').onclick = async () => {
        if (confirm('이 요청사항을 삭제하시겠습니까?')) {
          requests = requests.filter(r => r.id !== req.id);
          await saveRequests();
          closeModal(overlay);
          render();
          showToast('삭제되었습니다.');
        }
      };
    }

    overlay.querySelector('#r-save').onclick = async () => {
      const title = overlay.querySelector('#r-title').value.trim();
      if (!title) {
        showToast('업무명을 입력해주세요.');
        return;
      }
      const prevStatus = req.status;
      req.title = title;
      req.assignee = overlay.querySelector('#r-assignee').value.trim();
      req.requestDate = overlay.querySelector('#r-date').value;
      req.salesRep = overlay.querySelector('#r-rep').value.trim();
      req.dueDate = overlay.querySelector('#r-due').value;
      req.status = overlay.querySelector('#r-status').value;
      req.content = overlay.querySelector('#r-content').value.trim();
      req.checklist = rChecklistItems;
      req.link = overlay.querySelector('#r-link').value.trim();
      req.fileHandleKey = (overlay._attachedFile && overlay._attachedFile.fileHandleKey) || null;
      if (req.status === '반영완료' && prevStatus !== '반영완료') {
        // 이 수정 모달은(아래에서 보듯) 보드에 연결돼 있어도 그 카드 상태는
        // 건드리지 않으므로, syncLinkedTaskStatus 경로의 자동 기록을 기대할
        // 수 없다 - 여기서 직접 기록해야 이 저장 경로로 반영완료가 된 건이
        // 완료 이력에서 누락되지 않는다.
        if (!req.processedDate) req.processedDate = todayStr();
        logCompletion({ ...req, completedAt: req.processedDate, source: 'request' });
      }

      if (req.id) {
        const idx = requests.findIndex(r => r.id === req.id);
        if (idx >= 0) requests[idx] = req;
      } else {
        req.id = uid('req');
        requests.push(req);
      }

      await saveRequests();

      // "보드에 추가"로 Work Board에도 카드가 만들어져 있다면(boardTaskId로
      // 연결됨), 그 카드의 내용도 함께 최신화한다(진행 상태는 건드리지 않음).
      if (req.boardTaskId) {
        const linkedTask = tasks.find(t => t.id === req.boardTaskId);
        if (linkedTask) {
          linkedTask.title = req.title;
          linkedTask.assignee = req.assignee;
          linkedTask.customerName = req.salesRep;
          linkedTask.dueDate = req.dueDate;
          linkedTask.link = req.link;
          linkedTask.fileHandleKey = req.fileHandleKey;
          linkedTask.notes = req.content;
          await saveTasks();
        }
      }

      closeModal(overlay);
      render();
      showToast('저장되었습니다.');
    };
  }

