/* ======================================================================
 * 04i-sync-schedule.js
 * 정기업무(monthly_tasks) 동기화 - js/04d-account-api.js(apiListTasks/
 * apiUpsertTask/apiDeleteTask 패턴)와 js/04e-account-screens.js
 * (taskToApiPayload/apiTaskToLocal/syncTasksToServer/syncTasksFromServer)를
 * 그대로 본떠 monthlyTasks[] 배열에 대해 자체 완결적으로 구현한다.
 * accountApiFetch/accessToken/monthlyTasks/render()는 다른 파일에 이미
 * 정의되어 있는 전역을 그대로 사용한다.
 * ====================================================================== */

  // ── monthly-tasks 동기화 API 클라이언트 ────────────────────────────────
  function apiListMonthlyTasks() {
    return accountApiFetch('/sync/monthly-tasks');
  }
  function apiUpsertMonthlyTask(payload) {
    return accountApiFetch(`/sync/monthly-tasks/${encodeURIComponent(payload.id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
  function apiDeleteMonthlyTask(id) {
    return accountApiFetch(`/sync/monthly-tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  // ── camelCase(로컬) ↔ snake_case(서버) 매핑 ────────────────────────────
  function monthlyTaskToApiPayload(m) {
    return {
      id: m.id, day: m.day, category: m.category || null, title: m.title,
      detail: m.detail || null, link: m.link || null,
      file_handle_key: null, // 기기별 로컬 파일 참조라 동기화 제외(tasks의 file_handle_key와 동일한 원칙)
    };
  }
  function apiMonthlyTaskToLocal(row) {
    return {
      id: row.id, day: row.day, category: row.category || '', title: row.title,
      detail: row.detail || '', link: row.link || '', fileHandleKey: row.file_handle_key || '',
    };
  }

  // ── tasks 동기화(js/04e-account-screens.js)와 완전히 동일한 로직 ─────────
  let lastSyncedMonthlyTaskIds = new Set();
  let lastSyncedMonthlyTasksSnapshot = new Map(); // 동시편집 충돌 감지 기준(js/04-storage.js warnIfSyncOverwroteRemoteChanges)

  async function syncMonthlyTasksToServer() {
    if (!accessToken) return;
    const currentIds = new Set(monthlyTasks.map(m => m.id));
    const freshRemoteRows = await apiListMonthlyTasks().catch(() => null);
    if (freshRemoteRows) warnIfSyncOverwroteRemoteChanges('정기업무', freshRemoteRows, monthlyTasks, lastSyncedMonthlyTasksSnapshot);
    for (const oldId of lastSyncedMonthlyTaskIds) {
      if (!currentIds.has(oldId)) {
        await apiDeleteMonthlyTask(oldId).catch(() => {});
        lastSyncedMonthlyTasksSnapshot.delete(oldId);
      }
    }
    for (const m of monthlyTasks) {
      const updatedRow = await apiUpsertMonthlyTask(monthlyTaskToApiPayload(m));
      lastSyncedMonthlyTasksSnapshot.set(m.id, updatedRow);
    }
    lastSyncedMonthlyTaskIds = currentIds;
  }

  async function syncMonthlyTasksFromServer() {
    if (!accessToken) return;
    const rows = await apiListMonthlyTasks();
    monthlyTasks = rows.filter(r => !r.deleted_at).map(apiMonthlyTaskToLocal);
    monthlyTasks.sort((a, b) => a.day - b.day);
    lastSyncedMonthlyTaskIds = new Set(monthlyTasks.map(m => m.id));
    lastSyncedMonthlyTasksSnapshot = new Map(rows.map(r => [r.id, r]));
    render();
  }
