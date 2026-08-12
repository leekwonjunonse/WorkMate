/* ======================================================================
 * 23-modal-types.js
 * 업무유형 관리 모달
 * ====================================================================== */

  function openTypeManageModal() {
    removeExistingModal();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';

    const renderList = () => {
      return types.map(t => `
        <div class="type-manage-item">
          <span>${escapeHtml(t)}</span>
          <button type="button" class="del-row-btn del-type-btn" data-type="${escapeHtml(t)}">삭제</button>
        </div>
      `).join('');
    };

    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('🏷️', '업무 유형 관리')}
        <div class="type-manage-list" id="type-list-container">
          ${renderList()}
        </div>
        <div class="field-row" style="margin-top:10px;">
          <input type="text" id="new-type-input" placeholder="새 업무 유형 입력" style="flex:1;">
          <button type="button" class="btn-primary" id="add-type-btn">추가</button>
        </div>
        <div class="modal-actions" style="margin-top:20px;">
          <div></div>
          <button type="button" class="btn-secondary" id="t-close">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const bindTypeEvents = () => {
      overlay.querySelectorAll('.del-type-btn').forEach(btn => {
        btn.onclick = async () => {
          const target = btn.dataset.type;
          if (types.length <= 1) {
            alert('최소 1개의 유형은 유지해야 합니다.');
            return;
          }
          if (confirm(`'${target}' 유형을 삭제하시겠습니까?`)) {
            types = types.filter(t => t !== target);
            await saveTypes();
            overlay.querySelector('#type-list-container').innerHTML = renderList();
            bindTypeEvents();
            render();
            showToast('삭제되었습니다.');
          }
        };
      });
    };
    bindTypeEvents();

    overlay.querySelector('#add-type-btn').onclick = async () => {
      const val = overlay.querySelector('#new-type-input').value.trim();
      if (!val) return;
      if (types.includes(val)) {
        alert('이미 존재하는 유형입니다.');
        return;
      }
      types.push(val);
      await saveTypes();
      overlay.querySelector('#new-type-input').value = '';
      overlay.querySelector('#type-list-container').innerHTML = renderList();
      bindTypeEvents();
      render();
      showToast('추가되었습니다.');
    };

    overlay.querySelector('#t-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
  }

