/* ======================================================================
 * 25-modal-schedule-history.js
 * 정기업무 변경 이력 모달
 * ====================================================================== */

  function openScheduleHistoryModal() {
    removeExistingModal();
    const sortedLog = [...completionLog].sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box history-modal-box">
        ${modalHeaderHtml('🗂', `정기/일반 업무 완료 이력 (${sortedLog.length}건)`)}
        <div style="max-height:280px; overflow-y:auto; margin-bottom:12px;">
          ${sortedLog.length === 0 ? '<div class="empty-state">완료된 이력이 없습니다.</div>' : `
            <table class="history-table">
              <thead><tr><th>완료일</th><th>유형</th><th>업무명</th></tr></thead>
              <tbody>
                ${sortedLog.map(l => `
                  <tr>
                    <td>${escapeHtml(l.completedAt)}</td>
                    <td><span class="tag">${escapeHtml(l.type)}</span></td>
                    <td>${escapeHtml(l.title)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `}
        </div>
        <div class="modal-actions">
          <div>${sortedLog.length > 0 ? `<button type="button" class="btn-secondary danger-text" id="clear-history">이력 초기화</button>` : ''}</div>
          <button type="button" class="btn-secondary" id="history-close">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#history-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    const clearBtn = overlay.querySelector('#clear-history');
    if (clearBtn) {
      // 완료 이력(completionLog)은 트렌드 차트·PPT 보고서 "완료 실적" 섹션이
      // 참조하는 이 앱의 유일한 영구 이력 소스라, 실수로 지우면 과거 보고서를
      // 다시 만들 방법이 없다. 그래서 삭제 전에 반드시 백업 JSON을 먼저
      // 내려받게 하고, 삭제 의사도 건수를 직접 타이핑해 확인하게 한다.
      clearBtn.onclick = async () => {
        const count = completionLog.length;
        const typed = prompt(`완료 이력 ${count}건을 모두 삭제합니다. 되돌릴 수 없습니다.\n계속하려면 숫자 ${count}을(를) 입력하세요.`);
        if (typed === null) return;
        if (typed.trim() !== String(count)) {
          showToast('입력한 숫자가 일치하지 않아 취소되었습니다.');
          return;
        }
        const blob = new Blob([JSON.stringify(completionLog, null, 2)], { type: 'application/json' });
        downloadBlob(blob, `completion-log-backup-${todayStr()}.json`);
        completionLog = [];
        await saveCompletionLog();
        closeModal(overlay);
        showToast('이력을 백업 파일로 내려받고 초기화했습니다.');
      };
    }
  }

