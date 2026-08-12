/* ======================================================================
 * 04g-sync-claims.js
 * 사외고객(claims) 동기화 - js/04e-account-screens.js의 tasks 동기화 패턴
 * (taskToApiPayload/apiTaskToLocal/syncTasksToServer/syncTasksFromServer)을
 * 그대로 따른다. accountApiFetch/accessToken/claims 등 전역은 04d/04-storage
 * 등 다른 파일에 이미 정의되어 있으므로 그대로 재사용한다.
 *
 * 2026-08-09: 서버는 requests/claims를 customer_requests 테이블 하나로
 * 통합했다(channel='external', backlog.md 잔여 구현 9번). 로컬 상태(claims[]
 * 배열, customer 필드명)는 그대로 유지하고 이 파일에서만 channel/contact_name
 * 으로 매핑한다 - js/18-events-claims.js, js/22-modal-claim.js 등은
 * 손댈 필요가 없다.
 * ====================================================================== */

  // ── claims API 클라이언트(04d-account-api.js의 tasks 패턴 그대로) ──────
  function apiListClaims() {
    return accountApiFetch('/sync/customer-requests?channel=external');
  }
  function apiUpsertClaim(claimPayload) {
    return accountApiFetch(`/sync/customer-requests/${encodeURIComponent(claimPayload.id)}`, {
      method: 'PUT',
      body: JSON.stringify(claimPayload),
    });
  }
  function apiDeleteClaim(claimId) {
    return accountApiFetch(`/sync/customer-requests/${encodeURIComponent(claimId)}`, { method: 'DELETE' });
  }

  // ── claims 동기화 ────────────────────────────────────────────────────
  let lastSyncedClaimIds = new Set();
  let lastSyncedClaimsSnapshot = new Map(); // 동시편집 충돌 감지 기준(js/04-storage.js warnIfSyncOverwroteRemoteChanges)

  function claimToApiPayload(c) {
    return {
      id: c.id, channel: 'external', contact_name: c.customer || null,
      request_date: c.requestDate || null, processed_date: c.processedDate || null,
      due_date: c.dueDate || null, status: c.status || '대기',
      content: c.content || null, link: c.link || null,
      file_handle_key: null, // 기기별 로컬 파일 참조라 동기화 제외(tasks/requests와 동일한 방침)
      board_task_id: c.boardTaskId || null,
      archived_at: null,
    };
  }
  function apiClaimToLocal(row) {
    return {
      id: row.id, customer: row.contact_name || '',
      requestDate: row.request_date || '', processedDate: row.processed_date || '',
      dueDate: row.due_date || '', status: row.status || '대기',
      content: row.content || '', link: row.link || '',
      fileHandleKey: row.file_handle_key || '', boardTaskId: row.board_task_id || '',
    };
  }

  // 마지막 동기화 이후 로컬에서 사라진 id는 서버에서도 삭제 처리(소프트삭제)하고,
  // 지금 남아있는 전체를 업서트한다.
  async function syncClaimsToServer() {
    if (!accessToken) return;
    const currentIds = new Set(claims.map(c => c.id));
    const freshRemoteRows = await apiListClaims().catch(() => null);
    if (freshRemoteRows) warnIfSyncOverwroteRemoteChanges('사외고객', freshRemoteRows, claims, lastSyncedClaimsSnapshot);
    for (const oldId of lastSyncedClaimIds) {
      if (!currentIds.has(oldId)) {
        await apiDeleteClaim(oldId).catch(() => {});
        lastSyncedClaimsSnapshot.delete(oldId);
      }
    }
    for (const c of claims) {
      const updatedRow = await apiUpsertClaim(claimToApiPayload(c));
      lastSyncedClaimsSnapshot.set(c.id, updatedRow);
    }
    lastSyncedClaimIds = currentIds;
  }

  async function syncClaimsFromServer() {
    if (!accessToken) return;
    const rows = await apiListClaims();
    claims = rows.filter(r => !r.deleted_at).map(apiClaimToLocal);
    lastSyncedClaimIds = new Set(claims.map(c => c.id));
    lastSyncedClaimsSnapshot = new Map(rows.map(r => [r.id, r]));
    render();
  }
