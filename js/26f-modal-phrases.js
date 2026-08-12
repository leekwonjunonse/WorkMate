/* ======================================================================
 * 26f-modal-phrases.js
 * "문구 학습 관리" 모달 - 사용자가 자주 쓰는 문구를 등록/수정/삭제한다.
 * 저장은 04-storage.js의 learnedPhrases 배열 + loadLearnedPhrases/
 * saveLearnedPhrases가 담당하고, 등록된 문구는 35b-phrase-autocomplete.js가
 * 앱 전체 텍스트 입력창의 자동완성 추천에 그대로 사용한다.
 * 관리 도구 메뉴 연결: js/10-render-toolbars.js의 #phrases-manage-btn 클릭
 * 이벤트에서 openPhrasesManageModal()을 호출하도록 이벤트 바인딩 파일
 * (예: 15-events-board.js)에 한 줄 추가해야 한다 - 이 파일은 렌더/모달
 * 로직만 담당하고 툴바 버튼 클릭 배선은 하지 않는다(기존 관례와 동일).
 * ====================================================================== */

  function generatePhraseId() {
    return `ph_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function openPhrasesManageModal() {
    removeExistingModal();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = renderPhrasesModalInner();
    document.body.appendChild(overlay);
    wirePhrasesModalEvents(overlay);
  }

  function renderPhrasesModalInner() {
    const sorted = [...learnedPhrases].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const listHtml = sorted.length
      ? sorted.map(p => `
        <div class="phrase-row" data-id="${p.id}">
          <span class="phrase-row-text">${escapeHtml(p.text)}</span>
          <div class="phrase-row-actions">
            <button type="button" class="btn-secondary btn-sm phrase-edit-btn" data-id="${p.id}">수정</button>
            <button type="button" class="card-delete-btn phrase-delete-btn" data-id="${p.id}">삭제</button>
          </div>
        </div>`).join('')
      : `<p style="font-size:13px; color:var(--text-muted, #64748b); padding:12px 0;">
          등록된 문구가 없습니다. 아래에서 자주 쓰는 문구를 추가해보세요.
        </p>`;

    return `
      <div class="modal-box">
        ${modalHeaderHtml('💬', '문구 학습 관리')}
        <p style="font-size:13px; color:var(--text-muted, #64748b); line-height:1.6; margin-bottom:14px;">
          여기 등록한 문구는 제목·설명·메모 등 앱 전체 텍스트 입력창에서 타이핑 중
          자동완성 드롭다운으로 추천됩니다.
        </p>
        <div id="phrases-list" style="max-height:280px; overflow-y:auto; margin-bottom:16px;">
          ${listHtml}
        </div>
        <div class="phrase-add-form" style="display:flex; gap:8px; align-items:flex-start;">
          <textarea id="phrase-input" rows="2" placeholder="자주 쓰는 문구를 입력하세요"
            style="flex:1; resize:vertical; padding:8px; font-size:13px; border:1px solid var(--border, #e2e8f0); border-radius:6px;"></textarea>
          <button type="button" class="btn-primary" id="phrase-add-btn">추가</button>
        </div>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="phrases-modal-close">닫기</button>
          </div>
        </div>
      </div>
    `;
  }

  function wirePhrasesModalEvents(overlay) {
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
    overlay.querySelector('#phrases-modal-close').onclick = () => closeModal(overlay);

    const refresh = () => {
      overlay.innerHTML = renderPhrasesModalInner();
      wirePhrasesModalEvents(overlay);
    };

    overlay.querySelector('#phrase-add-btn').onclick = async () => {
      const input = overlay.querySelector('#phrase-input');
      const text = input.value.trim();
      if (!text) return;
      learnedPhrases.push({ id: generatePhraseId(), text, updatedAt: Date.now() });
      await saveLearnedPhrases();
      refresh();
    };

    overlay.querySelectorAll('.phrase-edit-btn').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const phrase = learnedPhrases.find(p => p.id === id);
        if (!phrase) return;
        const next = window.prompt('문구 수정', phrase.text);
        if (next === null) return; // 취소
        const trimmed = next.trim();
        if (!trimmed) return;
        phrase.text = trimmed;
        phrase.updatedAt = Date.now();
        await saveLearnedPhrases();
        refresh();
      };
    });

    overlay.querySelectorAll('.phrase-delete-btn').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        if (!window.confirm('이 문구를 삭제할까요?')) return;
        const idx = learnedPhrases.findIndex(p => p.id === id);
        if (idx === -1) return;
        learnedPhrases.splice(idx, 1);
        await saveLearnedPhrases();
        refresh();
      };
    });
  }
