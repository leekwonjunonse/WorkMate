/* ======================================================================
 * 04j-sync-settings.js
 * user_settings(업무유형 목록 + 화면/보고서 설정)·completion_log(완료 이력)
 * 동기화 - backlog.md 잔여 항목 1번. API 클라이언트 함수(apiGetUserSettings 등)는
 * 04d-account-api.js에 있다. accountApiFetch/accessToken/render()/uid()/
 * encryptString·decryptString과 각 설정 변수(types, boardCardViewMode 등,
 * js/01-state.js)는 다른 파일에 이미 정의되어 있다.
 *
 * tasks 등 5개 리소스와 달리 사용자당 값이 하나뿐이라(목록이 아님) upsert/
 * delete가 아니라 GET 전체/PUT 전체 하나씩만 있다. columnSortOrder는 로컬에
 * 저장되는 값이 아니라(런타임 전용, docs/backend-schema.md §7에서 언급만 되고
 * 실제 load/save 함수가 없음) 동기화 대상에서 제외했다.
 * ====================================================================== */

  // ── user_settings 동기화 ─────────────────────────────────────────────
  async function syncUserSettingsToServer() {
    if (!accessToken) return;
    const settings = {
      boardCardViewMode, tooltipsEnabled, darkModeEnabled, completionStampEnabled,
      gcalEmbedUrl, googleCalendarSyncEnabled, pptReportPersonaPrompt,
      reportPrompts, anonymizeTerms,
    };
    await apiPutUserSettings({ types: JSON.stringify(types), settings: JSON.stringify(settings) });
  }

  async function syncUserSettingsFromServer() {
    if (!accessToken) return;
    const row = await apiGetUserSettings();

    if (row.types) {
      try {
        types = JSON.parse(row.types);
        await safeStorage.set(TYPES_KEY, JSON.stringify(types));
      } catch (e) { /* 파싱 실패 시 로컬 값 유지 */ }
    }

    if (row.settings) {
      let s = {};
      try { s = JSON.parse(row.settings); } catch (e) { s = {}; }

      if (s.boardCardViewMode !== undefined) {
        boardCardViewMode = s.boardCardViewMode;
        await safeStorage.set(BOARD_CARD_VIEW_MODE_KEY, boardCardViewMode);
      }
      if (s.tooltipsEnabled !== undefined) {
        tooltipsEnabled = s.tooltipsEnabled;
        await safeStorage.set(TOOLTIPS_ENABLED_KEY, tooltipsEnabled ? '1' : '0');
        document.body.classList.toggle('tooltips-off', !tooltipsEnabled);
      }
      if (s.darkModeEnabled !== undefined) {
        darkModeEnabled = s.darkModeEnabled;
        await safeStorage.set(DARK_MODE_ENABLED_KEY, darkModeEnabled ? '1' : '0');
        document.body.classList.toggle('dark-mode', darkModeEnabled);
      }
      if (s.completionStampEnabled !== undefined) {
        completionStampEnabled = s.completionStampEnabled;
        await safeStorage.set(COMPLETION_STAMP_ENABLED_KEY, completionStampEnabled ? '1' : '0');
      }
      if (s.gcalEmbedUrl !== undefined) {
        gcalEmbedUrl = s.gcalEmbedUrl;
        await safeStorage.set(GCAL_EMBED_KEY, gcalEmbedUrl);
      }
      if (s.googleCalendarSyncEnabled !== undefined) {
        googleCalendarSyncEnabled = s.googleCalendarSyncEnabled;
        await safeStorage.set(GOOGLE_CALENDAR_SYNC_ENABLED_KEY, googleCalendarSyncEnabled ? '1' : '0');
      }
      if (s.pptReportPersonaPrompt !== undefined) {
        pptReportPersonaPrompt = s.pptReportPersonaPrompt;
        await safeStorage.set(PPT_REPORT_PERSONA_KEY, pptReportPersonaPrompt);
      }
      if (s.reportPrompts !== undefined) {
        reportPrompts = s.reportPrompts;
        await safeStorage.set(REPORT_PROMPTS_KEY, await encryptString(JSON.stringify(reportPrompts)));
      }
      if (s.anonymizeTerms !== undefined) {
        anonymizeTerms = s.anonymizeTerms;
        await safeStorage.set(ANONYMIZE_TERMS_KEY, await encryptString(JSON.stringify(anonymizeTerms)));
      }
    }
    render();
  }

  // ── completion_log 동기화 ────────────────────────────────────────────
  // 서버 행의 id로는 로컬 표시용 id(entry.id, uid('log'))가 아니라 taskId를
  // 쓴다 - 로컬에서도 같은 업무를 재완료하면 이전 로그를 지우고 새로 하나만
  // 남기므로(js/04-storage.js logCompletion), taskId를 PK로 upsert해야 서버에서도
  // 동일하게 "최신 완료 시점 하나만" 유지되고 되돌림/재완료를 반복해도 쌓이지 않는다.
  async function syncCompletionLogToServer() {
    if (!accessToken) return;
    for (const entry of completionLog) {
      const entryId = entry.taskId || entry.id;
      await apiUpsertCompletionLogEntry(entryId, {
        source: entry.source || 'board',
        completed_at: entry.completedAt || '',
        payload: JSON.stringify(entry),
      });
    }
  }

  async function syncCompletionLogFromServer() {
    if (!accessToken) return;
    const rows = await apiListCompletionLog();
    completionLog = rows.map(r => {
      let payload = {};
      try { payload = JSON.parse(r.payload); } catch (e) { payload = {}; }
      return {
        id: payload.id || uid('log'),
        taskId: payload.taskId || r.id,
        title: payload.title || '',
        type: payload.type || '',
        source: r.source || payload.source || 'board',
        dueDate: payload.dueDate || '',
        completedAt: r.completed_at || payload.completedAt || '',
      };
    });
    await safeStorage.set(COMPLETION_LOG_KEY, await encryptString(JSON.stringify(completionLog)));
    render();
  }
