/* ======================================================================
 * 26b-modal-reset-data.js
 * 배포용 버전 준비를 위한 항목별 데이터 초기화 모달
 * (사내고객/사외고객/정기업무/수시업무/업무달력을 개별적으로 초기화)
 * ====================================================================== */

  function openResetDataModal() {
    removeExistingModal();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('🧹', '데이터 초기화')}
        <p style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">배포용 버전을 만들 때, 아래 항목을 각각 개별적으로 초기화할 수 있습니다. 초기화하면 해당 데이터가 모두 삭제되며 되돌릴 수 없으니, 초기화 전에 JSON 백업을 먼저 받아두는 것을 권장합니다. (Work Board 카드는 이 초기화 대상에 포함되지 않습니다.)</p>
        <div class="autobackup-list">
          <div class="autobackup-item">
            <span>🤝 사내고객 (${requests.length}건)</span>
            <button type="button" class="btn-secondary danger-text reset-item-btn" data-target="requests" style="padding:4px 10px; font-size:11px;">초기화</button>
          </div>
          <div class="autobackup-item">
            <span>📞 사외고객 (${claims.length}건)</span>
            <button type="button" class="btn-secondary danger-text reset-item-btn" data-target="claims" style="padding:4px 10px; font-size:11px;">초기화</button>
          </div>
          <div class="autobackup-item">
            <span>🔁 정기업무 (${monthlyTasks.length}건)</span>
            <button type="button" class="btn-secondary danger-text reset-item-btn" data-target="schedule" style="padding:4px 10px; font-size:11px;">초기화</button>
          </div>
          <div class="autobackup-item">
            <span>📝 수시업무 (${adhocTasks.length}건)</span>
            <button type="button" class="btn-secondary danger-text reset-item-btn" data-target="adhoc" style="padding:4px 10px; font-size:11px;">초기화</button>
          </div>
          <div class="autobackup-item">
            <span>📅 업무달력 (연동/필터 설정)</span>
            <button type="button" class="btn-secondary danger-text reset-item-btn" data-target="calendar" style="padding:4px 10px; font-size:11px;">초기화</button>
          </div>
        </div>
        <div class="modal-actions" style="margin-top:16px;">
          <div></div>
          <button type="button" class="btn-secondary" id="reset-data-close">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#reset-data-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    const labels = { requests: '사내고객', claims: '사외고객', schedule: '정기업무', adhoc: '수시업무', calendar: '업무달력' };

    overlay.querySelectorAll('.reset-item-btn').forEach(btn => {
      btn.onclick = async () => {
        const target = btn.dataset.target;
        if (!confirm(`${labels[target]} 데이터를 정말 초기화하시겠습니까? 이 작업은 되돌릴 수 없습니다.`)) return;

        if (target === 'requests') {
          requests = [];
          selectedRequestIds.clear();
          await saveRequests();
        } else if (target === 'claims') {
          claims = [];
          selectedClaimIds.clear();
          await saveClaims();
        } else if (target === 'schedule') {
          monthlyTasks = [];
          selectedScheduleIds.clear();
          await saveSchedule();
        } else if (target === 'adhoc') {
          adhocTasks = [];
          selectedAdhocIds.clear();
          await saveAdhocTasks();
        } else if (target === 'calendar') {
          gcalEmbedUrl = '';
          calendarFilters = { board: true, schedule: true, request: true, claim: true, adhoc: true };
          calendarViewMode = 'board';
          await saveGcalEmbedUrl();
        }

        // 모달 전체를 닫지 않고 배경 데이터만 갱신한다 - 여러 항목을 이어서
        // 초기화하려는 흐름을 방해하지 않기 위함(닫기 버튼이나 Esc를 눌러야
        // 닫히도록). Esc 키 처리는 05-modal-base.js의 전역 핸들러가 이미
        // .modal-overlay 전체에 공용으로 적용하고 있어 별도 처리가 필요 없다.
        render();
        showToast(`${labels[target]} 데이터가 초기화되었습니다.`);

        // 방금 초기화한 항목의 건수 표시만 그 자리에서 0건으로 갱신한다
        // (업무달력 항목은 건수가 아니라 "연동/필터 설정" 문구라 건드리지 않음).
        if (target !== 'calendar') {
          const countSpan = btn.closest('.autobackup-item').querySelector('span');
          if (countSpan) countSpan.textContent = countSpan.textContent.replace(/\(\d+건\)/, '(0건)');
        }
        btn.disabled = true;
      };
    });
  }
