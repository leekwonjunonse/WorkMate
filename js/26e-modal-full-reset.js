/* ======================================================================
 * 26e-modal-full-reset.js
 * "전체 초기화" - Work Board 카드·API Key·저장 프롬프트까지 포함한 전체
 * storage를 지우는 신규 메뉴. 기존 26b-modal-reset-data.js(사내/사외고객·
 * 정기/수시업무만 개별 초기화)는 그대로 두고, 이건 완전히 별도의 메뉴다.
 *
 * Design Ref: docs/02-design/features/security-hardening.design.md §6 (FR-04/05/06)
 * 되돌릴 수 없는 파괴적 동작이라 2단계 확인을 거친다:
 *   1) confirm() 대화상자
 *   2) "초기화"라는 텍스트를 정확히 입력해야만 실행 버튼이 활성화됨
 * 마스터 비밀번호/잠금 설정 자체는 이 초기화 대상이 아니다(별도 관심사 -
 * 지우려면 "보안 잠금 설정 → 잠금 완전히 해제"를 따로 사용해야 한다).
 * ====================================================================== */

  async function resetAllStorage() {
    tasks = [];
    archivedTasks = [];
    requests = [];
    claims = [];
    monthlyTasks = [];
    adhocTasks = [];
    completionLog = [];
    geminiApiKey = '';
    // ppt-report-revamp(2026-08-04) - myPrompts(자유 개수)가 reportPrompts(고정
    // 5슬롯)로 교체됨에 따라, "전체 초기화"도 슬롯 개수(5)는 유지한 채 각
    // 슬롯의 내용만 비운다(js/33-modal-ppt-report.js FR-10과 동일한 원칙).
    reportPrompts = reportPrompts.map(p => ({ slot: p.slot, name: '', content: '', updatedAt: '' }));
    anonymizeTerms = [];
    selectedTaskIds.clear();
    selectedScheduleIds.clear();
    selectedRequestIds.clear();
    selectedClaimIds.clear();
    selectedAdhocIds.clear();

    await Promise.all([
      saveTasks(), saveArchivedTasks(), saveRequests(), saveClaims(),
      saveSchedule(), saveAdhocTasks(), saveCompletionLog(),
      saveGeminiApiKey(), saveReportPrompts(), saveAnonymizeTerms()
    ]);
  }

  function openFullResetModal() {
    removeExistingModal();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('🧨', '전체 초기화')}
        <div class="file-attach-status" style="background:var(--overdue-bg); border-color:#fecaca; color:var(--overdue); display:block; margin-bottom:14px; line-height:1.6;">
          ⚠ Work Board 카드, 사내/사외고객, 정기/수시업무, 보관함, 완료 이력, Gemini API 키,
          저장해둔 프롬프트, 가명 처리 목록까지 <strong>이 브라우저에 저장된 모든 업무 데이터</strong>가
          삭제됩니다. 되돌릴 수 없습니다.<br><br>
          (Ollama 서버 주소/모델명, AI 공급자 선택, 마스터 비밀번호 잠금 설정 자체는 지워지지 않습니다 - 별도로 해제하려면 "보안 잠금 설정"을 이용하세요.)
        </div>
        <button type="button" class="btn-secondary btn-sm" id="full-reset-backup-btn" style="margin-bottom:14px;">📥 먼저 JSON 백업 받기</button>
        <div class="field-group notes-section" id="full-reset-confirm-section" style="display:none;">
          <label class="field-label" style="color:var(--overdue);">"${FULL_RESET_CONFIRM_TEXT}"라고 정확히 입력하세요</label>
          <input type="text" id="full-reset-confirm-input" placeholder="${FULL_RESET_CONFIRM_TEXT}">
        </div>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="full-reset-close">닫기</button>
            <button type="button" class="btn-secondary danger-text" id="full-reset-start-btn">전체 초기화</button>
            <button type="button" class="btn-primary" id="full-reset-execute-btn" style="display:none;" disabled>지금 초기화</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
    overlay.querySelector('#full-reset-close').onclick = () => closeModal(overlay);
    overlay.querySelector('#full-reset-backup-btn').onclick = () => exportToJson();

    const confirmSection = overlay.querySelector('#full-reset-confirm-section');
    const confirmInput = overlay.querySelector('#full-reset-confirm-input');
    const executeBtn = overlay.querySelector('#full-reset-execute-btn');
    const startBtn = overlay.querySelector('#full-reset-start-btn');

    startBtn.onclick = () => {
      if (!confirm('정말 전체 데이터를 초기화하시겠습니까? 이 작업은 되돌릴 수 없습니다.')) return;
      startBtn.style.display = 'none';
      confirmSection.style.display = '';
      executeBtn.style.display = '';
      confirmInput.focus();
    };

    confirmInput.addEventListener('input', () => {
      executeBtn.disabled = confirmInput.value !== FULL_RESET_CONFIRM_TEXT;
    });

    executeBtn.onclick = async () => {
      if (confirmInput.value !== FULL_RESET_CONFIRM_TEXT) return; // 방어적 재확인
      executeBtn.disabled = true;
      executeBtn.textContent = '초기화 중...';
      try {
        await resetAllStorage();
        closeModal(overlay);
        render();
        showToast('전체 초기화가 완료되었습니다.');
      } catch (e) {
        // 2026-08-05 재검토 - js/04b-crypto-lock.js/27c-backup-encryption.js와
        // 동일하게 예외 처리가 없어 실패 시 버튼이 "초기화 중..."에서 영구히
        // 멈춰있던 gap을 메움.
        console.error('전체 초기화 실패:', e);
        showToast('초기화 중 오류가 발생했습니다. 다시 시도해주세요.');
        executeBtn.disabled = false;
        executeBtn.textContent = '지금 초기화';
      }
    };
  }
