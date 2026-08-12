/* ======================================================================
 * 04h-sync-adhoc.js
 * 수시업무(adhoc_tasks) 동기화 - js/04e-account-screens.js의 tasks 동기화
 * (taskToApiPayload/apiTaskToLocal/syncTasksToServer/syncTasksFromServer)와
 * 완전히 동일한 패턴을 adhocTasks 배열에 그대로 적용한다. accountApiFetch/
 * accessToken/adhocTasks는 04d-account-api.js·전역 상태에 이미 정의되어
 * 있으므로 여기서는 재정의하지 않고 그대로 가져다 쓴다.
 * ====================================================================== */

  // ── adhoc-tasks 동기화 API 클라이언트 ───────────────────────────────
  function apiListAdhocTasks() {
    return accountApiFetch('/sync/adhoc-tasks');
  }
  function apiUpsertAdhocTask(adhocTaskPayload) {
    return accountApiFetch(`/sync/adhoc-tasks/${encodeURIComponent(adhocTaskPayload.id)}`, {
      method: 'PUT',
      body: JSON.stringify(adhocTaskPayload),
    });
  }
  function apiDeleteAdhocTask(adhocTaskId) {
    return accountApiFetch(`/sync/adhoc-tasks/${encodeURIComponent(adhocTaskId)}`, { method: 'DELETE' });
  }

  // ── camelCase(로컬) ↔ snake_case(서버) 매핑 ─────────────────────────
  function adhocTaskToApiPayload(t) {
    return {
      id: t.id, title: t.title, type: t.type || null, priority: t.priority || '보통',
      status: t.status || '대기',
      receipt_date: t.receiptDate || null, processed_date: t.processedDate || null,
      due_date: t.dueDate || null,
      link: t.link || null, file_handle_key: null, // 기기별 로컬 파일 참조라 동기화 제외(tasks와 동일한 방침)
      notes: t.notes || null, checklist: t.checklist ? JSON.stringify(t.checklist) : null,
      customer_name: t.customerName || null, assignee: t.assignee || null,
      board_task_id: t.boardTaskId || null,
      completed_at: t.completedAt || null, archived_at: null,
    };
  }
  function apiAdhocTaskToLocal(row) {
    return {
      id: row.id, title: row.title, type: row.type || '', priority: row.priority || '보통',
      status: row.status || '대기',
      receiptDate: row.receipt_date || '', processedDate: row.processed_date || '',
      dueDate: row.due_date || '',
      link: row.link || '', notes: row.notes || '',
      checklist: row.checklist ? JSON.parse(row.checklist) : [],
      customerName: row.customer_name || '', assignee: row.assignee || '',
      boardTaskId: row.board_task_id || '',
      completedAt: row.completed_at || '',
    };
  }

  // ── 동기화 ────────────────────────────────────────────────────────
  let lastSyncedAdhocIds = new Set();
  let lastSyncedAdhocSnapshot = new Map(); // 동시편집 충돌 감지 기준(js/04-storage.js warnIfSyncOverwroteRemoteChanges)

  // 마지막 동기화 이후 로컬에서 사라진 id는 서버에서도 삭제 처리(소프트삭제)하고,
  // 지금 남아있는 전체를 업서트한다(syncTasksToServer와 동일한 방식).
  async function syncAdhocTasksToServer() {
    if (!accessToken) return;
    const currentIds = new Set(adhocTasks.map(t => t.id));
    const freshRemoteRows = await apiListAdhocTasks().catch(() => null);
    if (freshRemoteRows) warnIfSyncOverwroteRemoteChanges('수시업무', freshRemoteRows, adhocTasks, lastSyncedAdhocSnapshot);
    for (const oldId of lastSyncedAdhocIds) {
      if (!currentIds.has(oldId)) {
        await apiDeleteAdhocTask(oldId).catch(() => {});
        lastSyncedAdhocSnapshot.delete(oldId);
      }
    }
    for (const t of adhocTasks) {
      const updatedRow = await apiUpsertAdhocTask(adhocTaskToApiPayload(t));
      lastSyncedAdhocSnapshot.set(t.id, updatedRow);
    }
    lastSyncedAdhocIds = currentIds;
  }

  async function syncAdhocTasksFromServer() {
    if (!accessToken) return;
    const rows = await apiListAdhocTasks();
    adhocTasks = rows.filter(r => !r.deleted_at).map(apiAdhocTaskToLocal);
    lastSyncedAdhocIds = new Set(adhocTasks.map(t => t.id));
    lastSyncedAdhocSnapshot = new Map(rows.map(r => [r.id, r]));
    render();
  }
