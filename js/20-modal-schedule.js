/* ======================================================================
 * 20-modal-schedule.js
 * 정기업무 추가/수정 모달
 * ====================================================================== */

  function openScheduleModal(schedId) {
    removeExistingModal();
    const item = monthlyTasks.find(m => m.id === schedId) || {
      id: '', day: 1, category: types[0] || '일반업무', title: '', detail: '', link: ''
    };

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml(featureIcon('schedule', 20), item.id ? '정기업무 수정' : '정기업무 추가')}
        <div class="field-row">
          <div class="field-group" style="flex:0 0 100px;">
            <label class="field-label">매월 일자</label>
            <input type="number" id="s-day" min="1" max="31" value="${item.day}">
          </div>
          <div class="field-group">
            <label class="field-label">업무 구분</label>
            <select id="s-cat">${types.map(t => `<option value="${t}" ${t === item.category ? 'selected' : ''}>${t}</option>`).join('')}</select>
          </div>
        </div>
        <div class="field-group">
          <label class="field-label">업무명</label>
          <input type="text" id="s-title" value="${escapeHtml(item.title)}" placeholder="업무명 입력">
        </div>
        <div class="field-group notes-section">
          <label class="field-label">상세 설명</label>
          <textarea id="s-detail" placeholder="상세 설명 입력">${escapeHtml(item.detail || '')}</textarea>
        </div>
        <div class="field-group">
          <label class="field-label">관련 링크 (URL, PC 폴더/파일 경로 또는 텍스트)</label>
          <input type="text" id="s-link" value="${escapeHtml(item.link || '')}" placeholder="https://... 또는 D:\\폴더\\파일.xlsx / \\\\서버\\공유\\파일">
          ${linkToolsWidgetHtml('s-link')}
        </div>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="s-cancel">취소</button>
            <button type="button" class="btn-primary" id="s-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachAiSummarizeButtons(overlay);
    attachFileAttachHandlers(overlay);
    loadLinkedAttachmentIfAny(overlay, 's-link', item);

    overlay.querySelector('#s-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    overlay.querySelector('#s-save').onclick = async () => {
      const title = overlay.querySelector('#s-title').value.trim();
      if (!title) {
        showToast('업무명을 입력해주세요.');
        return;
      }
      item.day = parseInt(overlay.querySelector('#s-day').value, 10) || 1;
      item.category = overlay.querySelector('#s-cat').value;
      item.title = title;
      item.link = overlay.querySelector('#s-link').value.trim();
      item.fileHandleKey = (overlay._attachedFile && overlay._attachedFile.fileHandleKey) || null;
      item.detail = overlay.querySelector('#s-detail').value.trim();

      if (item.id) {
        const idx = monthlyTasks.findIndex(m => m.id === item.id);
        if (idx >= 0) monthlyTasks[idx] = item;
      } else {
        item.id = uid('m');
        monthlyTasks.push(item);
      }
      monthlyTasks.sort((a, b) => a.day - b.day);

      await saveSchedule();
      closeModal(overlay);
      render();
      showToast('저장되었습니다.');
    };
  }

