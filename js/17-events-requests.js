/* ======================================================================
 * 17-events-requests.js
 * 사내고객 탭 이벤트 (내부 데이터 식별자는 기존과 동일하게 'request' 유지)
 * ====================================================================== */

  // 표 안의 반복되는 행/버튼 이벤트는 사내고객 항목 수만큼 매 render()마다
  // 리스너를 새로 붙이는 대신, 위임(delegation) 구조로 스크립트 로드 시 한
  // 번만 등록한다(15-events-board.js와 동일한 원칙).
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest('.status-select');
    if (!sel) return;
    const reqId = sel.dataset.reqId;
    const req = requests.find(r => r.id === reqId);
    if (!req) return;
    req.status = sel.value;
    if (req.status === '반영완료') {
      if (!req.processedDate) req.processedDate = todayStr();
      // 보드 카드로 연결된 건은 syncLinkedTaskStatus()가 그 카드 자체를
      // 완료 처리하면서 이미 logCompletion()을 호출한다 - 여기서 또
      // 기록하면 같은 완료 건이 "완료 실적"에 두 줄로 중복 표시된다.
      // 보드에 없는(연결 안 된) 요청만 여기서 직접 기록해서, 이력에서
      // 아예 누락되던 기존 공백을 메운다.
      if (!req.boardTaskId) logCompletion({ ...req, completedAt: req.processedDate, source: 'request' });
    }
    await saveRequests();
    // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-02/FR-04
    // 보드에 추가된 카드가 있으면(req.boardTaskId) 그 카드 상태도 함께 갱신.
    await syncLinkedTaskStatus(req, 'request');
    render();
    showToast('상태가 변경되었습니다.');
  });

  document.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.edit-req-btn');
    if (editBtn) { openRequestModal(editBtn.dataset.reqId); return; }

    const addToBoardBtn = e.target.closest('.add-req-to-board-btn');
    if (addToBoardBtn) {
      const reqId = addToBoardBtn.dataset.reqId;
      const req = requests.find(r => r.id === reqId);
      if (!req) return;
      const newTask = {
        id: uid(),
        title: `[영업요청] ${req.salesRep}: ${req.content.slice(0, 30)}`,
        type: '영업요청',
        priority: '긴급',
        receiptDate: req.requestDate || '',
        processedDate: req.processedDate || '',
        dueDate: req.dueDate || todayStr(),
        link: req.link || '',
        notes: `요청사원: ${req.salesRep}\n요청내용: ${req.content}`,
        status: '대기',
        source: 'request'
      };
      tasks.push(newTask);
      req.boardTaskId = newTask.id;
      await Promise.all([saveTasks(), saveRequests()]);
      render();
      showToast('보드 대기 컬럼에 추가되었습니다.');
      return;
    }

    const delBtn = e.target.closest('.del-req-btn');
    if (delBtn) {
      if (confirm('이 사내고객 항목을 삭제하시겠습니까?')) {
        const reqId = delBtn.dataset.reqId;
        requests = requests.filter(r => r.id !== reqId);
        selectedRequestIds.delete(reqId);
        await saveRequests();
        render();
        showToast('삭제되었습니다.');
      }
      return;
    }

    // Ctrl(Cmd)+클릭으로 체크박스 없이도 바로 선택/해제 토글 (Work Board 카드와 동일한 조작감)
    const row = e.target.closest('.request-table tbody tr[data-req-id]');
    if (row) {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.target.closest('input, button, a, select')) return;
      e.preventDefault();
      const id = row.dataset.reqId;
      if (selectedRequestIds.has(id)) selectedRequestIds.delete(id);
      else selectedRequestIds.add(id);
      render();
    }
  });

  document.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.request-table tbody tr[data-req-id]');
    if (!row) return;
    if (e.target.closest('input, button, a, select')) return;
    openRequestModal(row.dataset.reqId);
  });

  document.addEventListener('change', (e) => {
    const chk = e.target.closest('.req-select-checkbox');
    if (!chk) return;
    const id = chk.dataset.reqId;
    if (chk.checked) selectedRequestIds.add(id);
    else selectedRequestIds.delete(id);
    render();
  });

  function attachRequestsEvents() {
    const addReqBtn = document.getElementById('add-request-btn');
    if (addReqBtn) {
      addReqBtn.addEventListener('click', () => openTaskModal(null, '영업요청'));
    }

    // 상태변경/수정/삭제/보드추가/행 클릭·더블클릭/체크박스 선택은 파일
    // 상단에서 위임(delegation)으로 스크립트 로드 시 한 번만 등록되므로
    // 여기서 다시 붙일 필요가 없다.

    const reqSelectAll = document.getElementById('req-select-all');
    if (reqSelectAll) {
      reqSelectAll.onchange = (e) => {
        const query = searchQuery.trim().toLowerCase();
        const sorted = requests.filter(r => {
          if (!query) return true;
          return (r.salesRep && r.salesRep.toLowerCase().includes(query)) ||
                 (r.content && r.content.toLowerCase().includes(query)) ||
                 (r.status && r.status.toLowerCase().includes(query));
        });
        if (e.target.checked) sorted.forEach(r => selectedRequestIds.add(r.id));
        else sorted.forEach(r => selectedRequestIds.delete(r.id));
        render();
      };
    }

    const reqBulkDeleteBtn = document.getElementById('req-bulk-delete-btn');
    if (reqBulkDeleteBtn) {
      reqBulkDeleteBtn.onclick = () => deleteSelectedRequests();
    }

    const reqBulkClearBtn = document.getElementById('req-bulk-clear-btn');
    if (reqBulkClearBtn) {
      reqBulkClearBtn.onclick = () => {
        selectedRequestIds.clear();
        render();
      };
    }
  }

  // "선택 삭제" 버튼과 Delete 키 삭제(14-events-common.js)가 공통으로 쓰는 로직.
  async function deleteSelectedRequests() {
    if (selectedRequestIds.size === 0) return;
    if (!confirm(`선택한 ${selectedRequestIds.size}건의 사내고객 항목을 삭제하시겠습니까?`)) return;
    requests = requests.filter(r => !selectedRequestIds.has(r.id));
    selectedRequestIds.clear();
    await saveRequests();
    render();
    showToast('선택한 사내고객 항목이 삭제되었습니다.');
  }

