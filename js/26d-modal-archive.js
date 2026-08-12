/* ======================================================================
 * 26d-modal-archive.js
 * 보관함 모달 - 완료 후 ARCHIVE_AFTER_DAYS일이 지나 활성 배열(tasks/requests/
 * claims/adhocTasks)에서 실제로 분리된 4개 보관 배열(archivedTasks/
 * archivedRequests/archivedClaims/archivedAdhocTasks)을 한 화면에서 함께
 * 검색/조회하고, 필요하면 원래 활성 배열로 복원하거나 완전히 삭제하는 화면.
 * 분리 자체는 04-storage.js의 archiveOldCompletedTasks()가 앱 시작 시
 * 처리하며, 이 모달은 그 결과만 다룬다.
 * (2026-08-06 - 예전엔 Work Board task만 아카이브 대상이라 사내고객/
 * 사외고객/수시업무는 완료돼도 활성 배열에 무한히 쌓였다. ARCHIVE_KINDS로
 * 4종을 같은 화면에서 다루도록 확장.)
 * ====================================================================== */

  let archiveSearchQuery = '';

  // kind별로 어느 활성/보관 배열을 쓰는지, 복원/삭제 후 어떻게 저장하는지를
  // 한 곳에 모아둔다 - 화면 렌더링·복원·삭제 로직이 이 표 하나만 보고 4종을
  // 동일하게 처리할 수 있게 하기 위함(kind마다 따로 4벌 코드를 쓰지 않기 위함).
  const ARCHIVE_KINDS = {
    task: { label: 'Work Board', getArchived: () => archivedTasks, setArchived: (v) => { archivedTasks = v; }, getActive: () => tasks, pushActive: (item) => tasks.push(item), saveActive: saveTasks, saveArchived: saveArchivedTasks },
    request: { label: '사내고객', getArchived: () => archivedRequests, setArchived: (v) => { archivedRequests = v; }, getActive: () => requests, pushActive: (item) => requests.push(item), saveActive: saveRequests, saveArchived: saveArchivedRequests },
    claim: { label: '사외고객', getArchived: () => archivedClaims, setArchived: (v) => { archivedClaims = v; }, getActive: () => claims, pushActive: (item) => claims.push(item), saveActive: saveClaims, saveArchived: saveArchivedClaims },
    adhoc: { label: '수시업무', getArchived: () => archivedAdhocTasks, setArchived: (v) => { archivedAdhocTasks = v; }, getActive: () => adhocTasks, pushActive: (item) => adhocTasks.push(item), saveActive: saveAdhocTasks, saveArchived: saveArchivedAdhocTasks }
  };

  function openArchiveModal() {
    removeExistingModal();
    archiveSearchQuery = '';
    renderArchiveModal();
  }

  function renderArchiveModal() {
    let overlay = document.getElementById('archive-modal-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.id = 'archive-modal-overlay';
      document.body.appendChild(overlay);
    }

    // 4개 보관 배열을 한 목록으로 합치되, 어느 종류에서 왔는지는 화면 표시와
    // 복원/삭제 대상 판별에만 쓰는 임시 표식(_kind)으로만 붙인다 - 원본
    // 배열/저장 데이터에는 저장되지 않는다.
    const merged = Object.keys(ARCHIVE_KINDS).flatMap(kind =>
      ARCHIVE_KINDS[kind].getArchived().map(item => ({ ...item, _kind: kind }))
    );

    const query = archiveSearchQuery.trim().toLowerCase();
    const filtered = merged
      .filter(t => {
        if (!query) return true;
        const typeTag = t.type || t.category || '';
        return (t.title && t.title.toLowerCase().includes(query)) ||
               (t.customerName && t.customerName.toLowerCase().includes(query)) ||
               typeTag.toLowerCase().includes(query);
      })
      .sort((a, b) => (b.completedAt || b.processedDate || '').localeCompare(a.completedAt || a.processedDate || ''));

    overlay.innerHTML = `
      <div class="modal-box history-modal-box">
        ${modalHeaderHtml(featureIcon('archive', 20), `보관함 - 완료 후 ${ARCHIVE_AFTER_DAYS}일 지난 업무 (${filtered.length}건)`)}
        <div class="field-group">
          <input type="text" id="archive-search-input" placeholder="🔍 업무명, 유형 검색..." value="${escapeHtml(archiveSearchQuery)}">
        </div>
        <div style="max-height:360px; overflow-y:auto; margin-bottom:12px;">
          ${filtered.length === 0 ? '<div class="empty-state">보관된 업무가 없습니다.</div>' : `
            <table class="history-table">
              <thead><tr><th>완료일</th><th>구분</th><th>유형</th><th>업무명</th><th></th></tr></thead>
              <tbody>
                ${filtered.map(t => {
                  // card-notes-summary(2026-08-07) 확장 - Work Board 카드와 동일한
                  // 규칙 기반 요약(06-domain-logic.js summarizeCardNotes)을 보관함
                  // 테이블에도 재사용. Gemini 호출 없음, 새 로직 재구현 없음.
                  const notesSummary = t.notes ? summarizeCardNotes(t.notes) : '';
                  return `
                  <tr class="archive-row" data-id="${t.id}" data-kind="${t._kind}">
                    <td>${escapeHtml(t.completedAt || t.processedDate || '-')}</td>
                    <td><span class="tag">${escapeHtml(ARCHIVE_KINDS[t._kind].label)}</span></td>
                    <td><span class="tag">${escapeHtml(t.type || t.category || '-')}</span></td>
                    <td>
                      <div>${escapeHtml((t.title || '').replace(/^\[(영업요청|고객요청)\]\s*/, ''))}</div>
                      ${notesSummary ? `<div class="archive-notes-summary" data-tooltip="상세 내용 요약(자동 생성, 규칙 기반 - AI 미사용)">📝 ${escapeHtml(notesSummary)}</div>` : ''}
                    </td>
                    <td class="archive-row-actions">
                      <button type="button" class="btn-secondary btn-sm archive-restore-btn" data-id="${t.id}" data-kind="${t._kind}" data-tooltip="다시 활성 목록으로 되돌립니다">↩ 복원</button>
                      <button type="button" class="card-delete-btn archive-delete-btn" data-id="${t.id}" data-kind="${t._kind}">삭제</button>
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          `}
        </div>
        <div class="modal-actions">
          <div></div>
          <button type="button" class="btn-secondary" id="archive-close">닫기</button>
        </div>
      </div>
    `;

    overlay.querySelector('#archive-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    // 검색 중 포커스/커서 위치를 잃지 않도록, 리렌더 후 같은 위치로 포커스를 복원
    const searchInput = overlay.querySelector('#archive-search-input');
    if (searchInput) {
      searchInput.oninput = (e) => {
        archiveSearchQuery = e.target.value;
        const caret = e.target.selectionStart;
        renderArchiveModal();
        const newInput = document.getElementById('archive-search-input');
        if (newInput) {
          newInput.focus();
          newInput.setSelectionRange(caret, caret);
        }
      };
    }

    // 보관된 항목은 더 이상 활성 배열 안에 있지 않아 모달을 열어 수정할 수
    // 없으므로, 편집이 필요하면 먼저 "복원"으로 활성 목록에 되돌린 뒤 수정한다.
    overlay.querySelectorAll('.archive-restore-btn').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const kind = ARCHIVE_KINDS[btn.dataset.kind];
        if (!kind) return;
        const archived = kind.getArchived();
        const idx = archived.findIndex(t => t.id === id);
        if (idx === -1) return;
        const [restored] = archived.splice(idx, 1);
        kind.setArchived(archived);
        kind.pushActive(restored);
        await kind.saveActive();
        await kind.saveArchived();
        renderArchiveModal();
        render();
        showToast('활성 목록으로 복원되었습니다.');
      };
    });

    overlay.querySelectorAll('.archive-delete-btn').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (confirm('이 항목을 완전히 삭제하시겠습니까? 되돌릴 수 없습니다.')) {
          const id = btn.dataset.id;
          const kind = ARCHIVE_KINDS[btn.dataset.kind];
          if (!kind) return;
          kind.setArchived(kind.getArchived().filter(t => t.id !== id));
          await kind.saveArchived();
          renderArchiveModal();
          showToast('삭제되었습니다.');
        }
      };
    });
  }
