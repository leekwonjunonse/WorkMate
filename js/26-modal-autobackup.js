/* ======================================================================
 * 26-modal-autobackup.js
 * 자동 백업 복원 모달
 * ====================================================================== */

  async function openAutoBackupModal() {
    removeExistingModal();
    const manifest = await getAutoBackupManifest();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box history-modal-box">
        ${modalHeaderHtml('🕐', `자동 백업 복원 (최근 ${AUTO_BACKUP_MAX}일)`)}
        <p style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">매일 접속 시 자동으로 생성되는 백업본을 선택하여 복원할 수 있습니다. (캐시 청구 전 정기 백업 권장)</p>
        <div class="autobackup-list">
          ${manifest.length === 0 ? '<div class="empty-state">저장된 자동 백업이 없습니다.</div>' : 
            manifest.slice().reverse().map(m => `
              <div class="autobackup-item">
                <span><strong>${m.date}</strong> 자동 백업</span>
                <button type="button" class="btn-primary restore-backup-btn" data-key="${m.key}" style="padding:4px 10px; font-size:11px;">복원하기</button>
              </div>
            `).join('')}
        </div>
        <div class="modal-actions" style="margin-top:16px;">
          <div></div>
          <button type="button" class="btn-secondary" id="autobackup-close">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#autobackup-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    overlay.querySelectorAll('.restore-backup-btn').forEach(btn => {
      btn.onclick = async () => {
        const key = btn.dataset.key;
        if (confirm('해당 날짜의 백업 데이터로 복원하시겠습니까? 현재 데이터가 덮어씌워집니다.')) {
          const val = await decryptString(await safeStorage.get(key));
          if (val) {
            try {
              const data = JSON.parse(val);
              if (data.headerTitles) headerTitles = data.headerTitles;
              if (data.tasks) tasks = data.tasks;
              if (data.requests) requests = data.requests;
              if (data.claims) claims = data.claims;
              if (data.monthlyTasks) monthlyTasks = data.monthlyTasks;
              if (data.adhocTasks) adhocTasks = data.adhocTasks;
              if (data.types) types = data.types;
              if (data.completionLog) completionLog = data.completionLog;

              // 잠금이 켜져 있으면 여기서도 다시 암호화해서 저장해야 한다
              // (그렇지 않으면 복원 직후 이 컬렉션들만 평문으로 남는다).
              await Promise.all([
                safeStorage.set(HEADER_TITLE_KEY, JSON.stringify(headerTitles)),
                safeStorage.set(TASKS_KEY, await encryptString(JSON.stringify(tasks))),
                safeStorage.set(REQUESTS_KEY, await encryptString(JSON.stringify(requests))),
                safeStorage.set(CLAIMS_KEY, await encryptString(JSON.stringify(claims))),
                safeStorage.set(SCHEDULE_KEY, await encryptString(JSON.stringify(monthlyTasks))),
                safeStorage.set(ADHOC_TASKS_KEY, await encryptString(JSON.stringify(adhocTasks))),
                safeStorage.set(TYPES_KEY, JSON.stringify(types)),
                safeStorage.set(COMPLETION_LOG_KEY, await encryptString(JSON.stringify(completionLog)))
              ]);

              closeModal(overlay);
              render();
              showToast('성공적으로 복원되었습니다.');
            } catch (e) {
              alert('백업 데이터 파싱 중 오류가 발생했습니다.');
            }
          }
        }
      };
    });
  }

