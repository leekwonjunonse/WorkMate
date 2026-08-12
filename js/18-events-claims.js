/* ======================================================================
 * 18-events-claims.js
 * 사외고객 탭 이벤트 (내부 데이터 식별자는 기존과 동일하게 'claim' 유지)
 * ====================================================================== */

  // 표 안의 반복되는 행/버튼 이벤트는 사외고객 항목 수만큼 매 render()마다
  // 리스너를 새로 붙이는 대신, 위임(delegation) 구조로 스크립트 로드 시 한
  // 번만 등록한다(15-events-board.js와 동일한 원칙).
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest('.claim-status-select');
    if (!sel) return;
    const claimId = sel.dataset.claimId;
    const claim = claims.find(c => c.id === claimId);
    if (!claim) return;
    claim.status = sel.value;
    if (claim.status === '반영완료') {
      if (!claim.processedDate) claim.processedDate = todayStr();
      // 보드 카드로 연결된 건은 syncLinkedTaskStatus()가 그 카드 자체를
      // 완료 처리하면서 이미 logCompletion()을 호출한다 - 여기서 또
      // 기록하면 같은 완료 건이 "완료 실적"에 두 줄로 중복 표시된다.
      // 보드에 없는(연결 안 된) 클레임만 여기서 직접 기록해서, 이력에서
      // 아예 누락되던 기존 공백을 메운다.
      if (!claim.boardTaskId) logCompletion({ ...claim, completedAt: claim.processedDate, source: 'claim' });
    }
    await saveClaims();
    // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-01/FR-04
    // 보드에 추가된 카드가 있으면(claim.boardTaskId) 그 카드 상태도 함께 갱신.
    await syncLinkedTaskStatus(claim, 'claim');
    render();
    showToast('상태가 변경되었습니다.');
  });

  document.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.edit-claim-btn');
    if (editBtn) { openClaimModal(editBtn.dataset.claimId); return; }

    const addToBoardBtn = e.target.closest('.add-claim-to-board-btn');
    if (addToBoardBtn) {
      const claimId = addToBoardBtn.dataset.claimId;
      const claim = claims.find(c => c.id === claimId);
      if (!claim) return;
      const newTask = {
        id: uid(),
        title: `[고객요청] ${claim.customer}: ${claim.content.slice(0, 30)}`,
        type: '고객요청',
        priority: '긴급',
        receiptDate: claim.requestDate || '',
        processedDate: claim.processedDate || '',
        dueDate: claim.dueDate || todayStr(),
        link: claim.link || '',
        notes: `고객/회사명: ${claim.customer}\n민원내용: ${claim.content}`,
        status: '대기',
        source: 'claim'
      };
      tasks.push(newTask);
      claim.boardTaskId = newTask.id;
      await Promise.all([saveTasks(), saveClaims()]);
      render();
      showToast('보드 대기 컬럼에 추가되었습니다.');
      return;
    }

    const delBtn = e.target.closest('.del-claim-btn');
    if (delBtn) {
      if (confirm('이 사외고객 항목을 삭제하시겠습니까?')) {
        const claimId = delBtn.dataset.claimId;
        claims = claims.filter(c => c.id !== claimId);
        selectedClaimIds.delete(claimId);
        await saveClaims();
        render();
        showToast('삭제되었습니다.');
      }
      return;
    }

    const row = e.target.closest('.request-table tbody tr[data-claim-id]');
    if (row) {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.target.closest('input, button, a, select')) return;
      e.preventDefault();
      const id = row.dataset.claimId;
      if (selectedClaimIds.has(id)) selectedClaimIds.delete(id);
      else selectedClaimIds.add(id);
      render();
    }
  });

  document.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.request-table tbody tr[data-claim-id]');
    if (!row) return;
    if (e.target.closest('input, button, a, select')) return;
    openClaimModal(row.dataset.claimId);
  });

  document.addEventListener('change', (e) => {
    const chk = e.target.closest('.claim-select-checkbox');
    if (!chk) return;
    const id = chk.dataset.claimId;
    if (chk.checked) selectedClaimIds.add(id);
    else selectedClaimIds.delete(id);
    render();
  });

  function attachClaimsEvents() {
    const addClaimBtn = document.getElementById('add-claim-btn');
    if (addClaimBtn) {
      addClaimBtn.addEventListener('click', () => openTaskModal(null, '고객요청'));
    }

    // 상태변경/수정/삭제/보드추가/행 클릭·더블클릭/체크박스 선택은 파일
    // 상단에서 위임(delegation)으로 스크립트 로드 시 한 번만 등록되므로
    // 여기서 다시 붙일 필요가 없다.

    const claimSelectAll = document.getElementById('claim-select-all');
    if (claimSelectAll) {
      claimSelectAll.onchange = (e) => {
        const query = searchQuery.trim().toLowerCase();
        const sorted = claims.filter(c => {
          if (!query) return true;
          return (c.customer && c.customer.toLowerCase().includes(query)) ||
                 (c.content && c.content.toLowerCase().includes(query)) ||
                 (c.status && c.status.toLowerCase().includes(query));
        });
        if (e.target.checked) sorted.forEach(c => selectedClaimIds.add(c.id));
        else sorted.forEach(c => selectedClaimIds.delete(c.id));
        render();
      };
    }

    const claimBulkDeleteBtn = document.getElementById('claim-bulk-delete-btn');
    if (claimBulkDeleteBtn) {
      claimBulkDeleteBtn.onclick = () => deleteSelectedClaims();
    }

    const claimBulkClearBtn = document.getElementById('claim-bulk-clear-btn');
    if (claimBulkClearBtn) {
      claimBulkClearBtn.onclick = () => {
        selectedClaimIds.clear();
        render();
      };
    }
  }

  // "선택 삭제" 버튼과 Delete 키 삭제(14-events-common.js)가 공통으로 쓰는 로직.
  async function deleteSelectedClaims() {
    if (selectedClaimIds.size === 0) return;
    if (!confirm(`선택한 ${selectedClaimIds.size}건의 사외고객 항목을 삭제하시겠습니까?`)) return;
    claims = claims.filter(c => !selectedClaimIds.has(c.id));
    selectedClaimIds.clear();
    await saveClaims();
    render();
    showToast('선택한 사외고객 항목이 삭제되었습니다.');
  }

