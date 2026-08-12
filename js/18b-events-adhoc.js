/* ======================================================================
 * 18b-events-adhoc.js
 * 수시업무 탭 이벤트 (정기업무 스타일의 리스트/표 형태)
 * ====================================================================== */

  // 표 안의 반복되는 행/버튼 이벤트는 수시업무 항목 수만큼 매 render()마다
  // 리스너를 새로 붙이는 대신, 위임(delegation) 구조로 스크립트 로드 시 한
  // 번만 등록한다(15-events-board.js와 동일한 원칙).
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest('.adhoc-status-select');
    if (!sel) return;
    const id = sel.dataset.adhocId;
    const item = adhocTasks.find(t => t.id === id);
    if (!item) return;
    const newStatus = sel.value;
    const isNewlyCompleted = newStatus === '완료' && item.status !== '완료';
    item.status = newStatus;
    if (isNewlyCompleted) {
      if (!item.processedDate) item.processedDate = todayStr();
      item.completedAt = todayStr();
      logCompletion(item);
    }
    await saveAdhocTasks();
    // 보드에 추가된 건이 있으면(item.boardTaskId) 그 카드 상태도 함께 갱신.
    await syncLinkedTaskStatus(item, 'adhoc');
    render();
    showToast('상태가 변경되었습니다.');
  });

  document.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.edit-adhoc-btn');
    if (editBtn) { openAdhocEditModal(editBtn.dataset.adhocId); return; }

    const addToBoardBtn = e.target.closest('.add-adhoc-to-board-btn');
    if (addToBoardBtn) {
      const id = addToBoardBtn.dataset.adhocId;
      const item = adhocTasks.find(t => t.id === id);
      if (!item) return;
      const newTask = {
        id: uid(),
        title: item.title,
        type: item.type,
        priority: item.priority || '보통',
        receiptDate: item.receiptDate || '',
        processedDate: item.processedDate || '',
        dueDate: item.dueDate || todayStr(),
        link: item.link || '',
        notes: item.notes || '',
        status: '대기',
        source: 'adhoc'
      };
      tasks.push(newTask);
      item.boardTaskId = newTask.id;
      await Promise.all([saveTasks(), saveAdhocTasks()]);
      render();
      showToast('보드 대기 컬럼에 추가되었습니다.');
      return;
    }

    const delBtn = e.target.closest('.del-adhoc-btn');
    if (delBtn) {
      if (confirm('이 수시업무 항목을 삭제하시겠습니까?')) {
        const id = delBtn.dataset.adhocId;
        adhocTasks = adhocTasks.filter(t => t.id !== id);
        selectedAdhocIds.delete(id);
        await saveAdhocTasks();
        render();
        showToast('삭제되었습니다.');
      }
      return;
    }

    const row = e.target.closest('.request-table tbody tr[data-adhoc-id]');
    if (row) {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.target.closest('input, button, a, select')) return;
      e.preventDefault();
      const id = row.dataset.adhocId;
      if (selectedAdhocIds.has(id)) selectedAdhocIds.delete(id);
      else selectedAdhocIds.add(id);
      render();
    }
  });

  document.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.request-table tbody tr[data-adhoc-id]');
    if (!row) return;
    if (e.target.closest('input, button, a, select')) return;
    openAdhocEditModal(row.dataset.adhocId);
  });

  document.addEventListener('change', (e) => {
    const chk = e.target.closest('.adhoc-select-checkbox');
    if (!chk) return;
    const id = chk.dataset.adhocId;
    if (chk.checked) selectedAdhocIds.add(id);
    else selectedAdhocIds.delete(id);
    render();
  });

  function attachAdhocEvents() {
    const addAdhocBtn = document.getElementById('add-adhoc-btn');
    if (addAdhocBtn) {
      addAdhocBtn.addEventListener('click', () => openTaskModal(null, '개인업무'));
    }

    // 상태변경/수정/삭제/보드추가/행 클릭·더블클릭/체크박스 선택은 파일
    // 상단에서 위임(delegation)으로 스크립트 로드 시 한 번만 등록되므로
    // 여기서 다시 붙일 필요가 없다.

    const adhocSelectAll = document.getElementById('adhoc-select-all');
    if (adhocSelectAll) {
      adhocSelectAll.onchange = (e) => {
        const query = searchQuery.trim().toLowerCase();
        const filtered = adhocTasks
          .filter(t => {
            if (!query) return true;
            return (t.title && t.title.toLowerCase().includes(query)) ||
                   (t.notes && t.notes.toLowerCase().includes(query)) ||
                   (t.type && t.type.toLowerCase().includes(query));
          });
        if (e.target.checked) filtered.forEach(t => selectedAdhocIds.add(t.id));
        else filtered.forEach(t => selectedAdhocIds.delete(t.id));
        render();
      };
    }

    const adhocBulkDeleteBtn = document.getElementById('adhoc-bulk-delete-btn');
    if (adhocBulkDeleteBtn) {
      adhocBulkDeleteBtn.onclick = () => deleteSelectedAdhocTasks();
    }

    const adhocBulkClearBtn = document.getElementById('adhoc-bulk-clear-btn');
    if (adhocBulkClearBtn) {
      adhocBulkClearBtn.onclick = () => {
        selectedAdhocIds.clear();
        render();
      };
    }
  }

  // "선택 삭제" 버튼과 Delete 키 삭제(14-events-common.js)가 공통으로 쓰는 로직.
  async function deleteSelectedAdhocTasks() {
    if (selectedAdhocIds.size === 0) return;
    if (!confirm(`선택한 ${selectedAdhocIds.size}건의 수시업무 항목을 삭제하시겠습니까?`)) return;
    adhocTasks = adhocTasks.filter(t => !selectedAdhocIds.has(t.id));
    selectedAdhocIds.clear();
    await saveAdhocTasks();
    render();
    showToast('선택한 수시업무 항목이 삭제되었습니다.');
  }
