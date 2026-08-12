/* ======================================================================
 * 16-events-schedule.js
 * 정기업무 탭 이벤트(월 선택, 업무 추가/일괄추가, 이력보기 등)
 * ====================================================================== */

  // 표 안의 반복되는 행/버튼 이벤트(보드추가/수정/삭제/선택/행 클릭)는 정기업무
  // 항목 수만큼 매 render()마다 리스너를 새로 붙이는 대신, 위임(delegation)
  // 구조로 스크립트 로드 시 한 번만 등록한다(15-events-board.js와 동일한 원칙).
  document.addEventListener('click', async (e) => {
    const addBtn = e.target.closest('.add-sched-to-board');
    if (addBtn) {
      const schedId = addBtn.dataset.id;
      const item = monthlyTasks.find(m => m.id === schedId);
      if (!item) return;
      const dueDateMap = computeScheduleDueDates(scheduleMonth, monthlyTasks);
      const dueDate = dueDateMap.get(item.id);
      tasks.push({
        id: uid(),
        title: item.title,
        type: item.category || '일반업무',
        priority: '보통',
        dueDate: dueDate,
        link: item.link || '',
        notes: item.detail || '',
        status: '대기',
        source: 'schedule'
      });
      await saveTasks();
      render();
      showToast('보드에 추가되었습니다.');
      return;
    }

    const editBtn = e.target.closest('.edit-sched-btn');
    if (editBtn) { openScheduleModal(editBtn.dataset.id); return; }

    const delBtn = e.target.closest('.del-sched-btn');
    if (delBtn) {
      if (confirm('이 정기업무 항목을 삭제하시겠습니까?')) {
        monthlyTasks = monthlyTasks.filter(m => m.id !== delBtn.dataset.id);
        await saveSchedule();
        render();
        showToast('삭제되었습니다.');
      }
      return;
    }

    const jumpLink = e.target.closest('.jump-to-requests');
    if (jumpLink) {
      e.preventDefault();
      currentTab = 'requests';
      render();
      return;
    }

    // 행을 Ctrl(Cmd)+클릭하면 체크박스 없이도 바로 선택/해제 토글된다.
    // 단, 체크박스/버튼/링크 자체 클릭은 각자의 동작과 겹치지 않도록 제외.
    const row = e.target.closest('.schedule-table tbody tr[data-id]');
    if (row) {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.target.closest('input, button, a, select')) return;
      e.preventDefault();
      const id = row.dataset.id;
      if (selectedScheduleIds.has(id)) selectedScheduleIds.delete(id);
      else selectedScheduleIds.add(id);
      render();
    }
  });

  // 행을 더블클릭해도 "수정" 버튼을 누른 것과 동일하게 수정 모달이 열리도록.
  document.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.schedule-table tbody tr[data-id]');
    if (!row) return;
    if (e.target.closest('input, button, a, select')) return;
    openScheduleModal(row.dataset.id);
  });

  document.addEventListener('change', (e) => {
    const chk = e.target.closest('.sched-select-checkbox');
    if (!chk) return;
    const id = chk.dataset.id;
    if (chk.checked) selectedScheduleIds.add(id);
    else selectedScheduleIds.delete(id);
    render();
  });

  function attachScheduleEvents() {
    const monthInput = document.getElementById('schedule-month');
    if (monthInput) {
      monthInput.addEventListener('change', (e) => {
        scheduleMonth = e.target.value;
        render();
      });
    }

    // 2026-08-08: 정기업무는 반복 템플릿이라 다른 3종(사내고객/사외고객/수시업무)과
    // 데이터 모델이 근본적으로 달라(day/category/title만 있고 상태·마감일 개념이
    // 없음), 통합 등록 모달(openNewItemModal)에서 완전히 분리해 전용 모달
    // (openScheduleModal, js/20-modal-schedule.js - 원래 "수정"에만 쓰이던 모달을
    // 그대로 재사용, schedId를 안 넘기면 신규 등록 모드로 동작함)로 직접 연결한다.
    const addSchedBtn = document.getElementById('add-sched-btn');
    if (addSchedBtn) {
      addSchedBtn.addEventListener('click', () => openScheduleModal());
    }

    const addAllBtn = document.getElementById('add-all-btn');
    if (addAllBtn) {
      addAllBtn.addEventListener('click', async () => {
        if (!confirm(`${scheduleMonth} 월의 정기업무 중 아직 보드에 추가되지 않은 항목들을 모두 '대기' 컬럼에 추가하시겠습니까?`)) return;
        let addedCount = 0;
        const dueDateMap = computeScheduleDueDates(scheduleMonth, monthlyTasks);
        monthlyTasks.forEach(item => {
          const dueDate = dueDateMap.get(item.id);
          const exists = tasks.some(t => t.title === item.title && t.dueDate === dueDate);
          if (!exists) {
            tasks.push({
              id: uid(),
              title: item.title,
              type: item.category || '일반업무',
              priority: '보통',
              dueDate: dueDate,
              link: item.link || '',
              notes: item.detail || '',
              status: '대기',
              source: 'schedule'
            });
            addedCount++;
          }
        });
        if (addedCount > 0) {
          await saveTasks();
          render();
          showToast(`${addedCount}건의 정기업무가 보드에 추가되었습니다.`);
        } else {
          showToast('추가할 새로운 정기업무가 없습니다.');
        }
      });
    }

    const historyBtn = document.getElementById('schedule-history-btn');
    if (historyBtn) {
      historyBtn.addEventListener('click', openScheduleHistoryModal);
    }

    // 엑셀 양식 다운로드/일괄 업로드/내역 다운로드 (js/35-modal-schedule-excel.js)
    const schedTemplateBtn = document.getElementById('sched-template-btn');
    if (schedTemplateBtn) {
      schedTemplateBtn.addEventListener('click', downloadScheduleTemplate);
    }
    const schedUploadBtn = document.getElementById('sched-upload-btn');
    if (schedUploadBtn) {
      schedUploadBtn.addEventListener('click', openScheduleUploadModal);
    }
    const schedExportBtn = document.getElementById('sched-export-btn');
    if (schedExportBtn) {
      schedExportBtn.addEventListener('click', exportScheduleToExcel);
    }

    // 보드추가/수정/삭제/행 클릭·더블클릭/체크박스 선택은 파일 상단에서
    // 위임(delegation)으로 스크립트 로드 시 한 번만 등록되므로 여기서 다시
    // 붙일 필요가 없다.

    const schedSelectAll = document.getElementById('sched-select-all');
    if (schedSelectAll) {
      schedSelectAll.onchange = (e) => {
        const query = searchQuery.trim().toLowerCase();
        const filteredSchedule = monthlyTasks.filter(item => {
          if (!query) return true;
          return (item.title && item.title.toLowerCase().includes(query)) ||
                 (item.detail && item.detail.toLowerCase().includes(query)) ||
                 (item.category && item.category.toLowerCase().includes(query));
        });
        if (e.target.checked) filteredSchedule.forEach(item => selectedScheduleIds.add(item.id));
        else filteredSchedule.forEach(item => selectedScheduleIds.delete(item.id));
        render();
      };
    }

    const schedBulkDeleteBtn = document.getElementById('sched-bulk-delete-btn');
    if (schedBulkDeleteBtn) {
      schedBulkDeleteBtn.onclick = () => deleteSelectedSchedule();
    }

    const schedBulkClearBtn = document.getElementById('sched-bulk-clear-btn');
    if (schedBulkClearBtn) {
      schedBulkClearBtn.onclick = () => {
        selectedScheduleIds.clear();
        render();
      };
    }
  }

  // "선택 삭제" 버튼과 Delete 키 삭제(14-events-common.js)가 공통으로 쓰는 로직.
  async function deleteSelectedSchedule() {
    if (selectedScheduleIds.size === 0) return;
    if (!confirm(`선택한 ${selectedScheduleIds.size}건의 정기업무를 삭제하시겠습니까?`)) return;
    monthlyTasks = monthlyTasks.filter(m => !selectedScheduleIds.has(m.id));
    selectedScheduleIds.clear();
    await saveSchedule();
    render();
    showToast('선택한 정기업무가 삭제되었습니다.');
  }

