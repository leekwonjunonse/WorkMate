/* ======================================================================
 * 04f-sync-requests.js
 * 사내고객(requests) 동기화 - js/04e-account-screens.js의 tasks 동기화
 * 패턴(taskToApiPayload/apiTaskToLocal/syncTasksToServer/syncTasksFromServer)을
 * 그대로 따른다. accountApiFetch/accessToken/requests[]/render()는 다른
 * 파일(04d-account-api.js, 04e-account-screens.js 등)에 이미 정의되어 있다.
 *
 * 2026-08-09: 서버는 requests/claims를 customer_requests 테이블 하나로
 * 통합했다(channel='internal', backlog.md 잔여 구현 9번). 로컬 상태(requests[]
 * 배열, salesRep 필드명)는 그대로 유지하고 이 파일에서만 channel/contact_name
 * 으로 매핑한다 - js/17-events-requests.js, js/21-modal-request.js 등은
 * 손댈 필요가 없다.
 * ====================================================================== */

  // ── requests 동기화 API 클라이언트 ──────────────────────────────────
  function apiListRequests() {
    return accountApiFetch('/sync/customer-requests?channel=internal');
  }
  function apiUpsertRequest(requestPayload) {
    return accountApiFetch(`/sync/customer-requests/${encodeURIComponent(requestPayload.id)}`, {
      method: 'PUT',
      body: JSON.stringify(requestPayload),
    });
  }
  function apiDeleteRequest(requestId) {
    return accountApiFetch(`/sync/customer-requests/${encodeURIComponent(requestId)}`, { method: 'DELETE' });
  }

  // ── requests 동기화 ─────────────────────────────────────────────────
  let lastSyncedRequestIds = new Set();
  let lastSyncedRequestsSnapshot = new Map(); // 동시편집 충돌 감지 기준(js/04-storage.js warnIfSyncOverwroteRemoteChanges)

  function requestToApiPayload(r) {
    return {
      id: r.id, channel: 'internal', contact_name: r.salesRep || null, request_date: r.requestDate || null,
      processed_date: r.processedDate || null, due_date: r.dueDate || null,
      status: r.status || '대기', content: r.content || null, link: r.link || null,
      file_handle_key: null, // 기기별 로컬 파일 참조라 동기화 제외(tasks와 동일한 정책)
      board_task_id: r.boardTaskId || null, archived_at: null,
    };
  }
  function apiRequestToLocal(row) {
    return {
      id: row.id, salesRep: row.contact_name || '', requestDate: row.request_date || '',
      processedDate: row.processed_date || '', dueDate: row.due_date || '',
      status: row.status || '대기', content: row.content || '', link: row.link || '',
      fileHandleKey: row.file_handle_key || '', boardTaskId: row.board_task_id || '',
    };
  }

  // 마지막 동기화 이후 로컬에서 사라진 id는 서버에서도 삭제 처리(소프트삭제)하고,
  // 지금 남아있는 전체를 업서트한다(tasks와 동일한 정책 - todo: 변경분만 diff).
  async function syncRequestsToServer() {
    if (!accessToken) return;
    const currentIds = new Set(requests.map(r => r.id));
    const freshRemoteRows = await apiListRequests().catch(() => null);
    if (freshRemoteRows) warnIfSyncOverwroteRemoteChanges('사내고객', freshRemoteRows, requests, lastSyncedRequestsSnapshot);
    for (const oldId of lastSyncedRequestIds) {
      if (!currentIds.has(oldId)) {
        await apiDeleteRequest(oldId).catch(() => {});
        lastSyncedRequestsSnapshot.delete(oldId);
      }
    }
    for (const r of requests) {
      const updatedRow = await apiUpsertRequest(requestToApiPayload(r));
      lastSyncedRequestsSnapshot.set(r.id, updatedRow);
    }
    lastSyncedRequestIds = currentIds;
  }

  async function syncRequestsFromServer() {
    if (!accessToken) return;
    const rows = await apiListRequests();
    requests = rows.filter(r => !r.deleted_at).map(apiRequestToLocal);
    lastSyncedRequestIds = new Set(requests.map(r => r.id));
    lastSyncedRequestsSnapshot = new Map(rows.map(r => [r.id, r]));
    render();
  }
