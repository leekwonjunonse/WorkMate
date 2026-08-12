/* ======================================================================
 * 04-storage.js
 * 영속성 계층: safeStorage(artifact storage/localStorage 폴백), 각 데이터별 load/save, 로컬 파일 동기화(File System Access API), 자동 백업
 * ====================================================================== */

  // ── localStorage → IndexedDB 전환 ──────────────────────────────────────
  // 하루 50건 이상씩 오래 누적되는 개인 업무 특성상 localStorage(도메인당 5~10MB
  // 제한)만으로는 언젠가 용량 초과(QuotaExceededError)가 날 수 있어, 브라우저
  // 내장 IndexedDB(수백MB~ 이상, 브라우저별로 다르지만 훨씬 넉넉함)로 저장소를
  // 옮긴다. 키-값 형태 그대로(JSON 문자열 값) 저장하므로 기존 load*/save*
  // 함수들은 손댈 필요 없이 safeStorage.get/set 만 교체하면 된다.
  const IDB_KV_DB = 'billing-board-kv-db';
  const IDB_KV_STORE = 'kv';
  const IDB_KV_VERSION = 1;
  const LS_MIGRATION_FLAG_KEY = 'billing-board-idb-migrated-v1';

  let idbKvPromise = null;
  function openKvDb() {
    if (idbKvPromise) return idbKvPromise;
    idbKvPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('이 브라우저는 IndexedDB를 지원하지 않습니다.')); return; }
      const req = indexedDB.open(IDB_KV_DB, IDB_KV_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_KV_STORE)) {
          req.result.createObjectStore(IDB_KV_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(e => { idbKvPromise = null; throw e; }); // 실패하면 다음 호출에서 재시도할 수 있게 캐시하지 않음
    return idbKvPromise;
  }

  function idbGet(key) {
    return openKvDb().then(db => new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(IDB_KV_STORE, 'readonly');
        const req = tx.objectStore(IDB_KV_STORE).get(key);
        req.onsuccess = () => resolve(req.result === undefined ? null : req.result);
        req.onerror = () => reject(req.error);
      } catch (e) { reject(e); }
    }));
  }

  function idbSet(key, val) {
    return openKvDb().then(db => new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(IDB_KV_STORE, 'readwrite');
        tx.objectStore(IDB_KV_STORE).put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      } catch (e) { reject(e); }
    }));
  }

  // localStorage/IndexedDB 둘 다 브라우저마다 표현은 조금씩 다르지만
  // (DOMException name === 'QuotaExceededError', 코드 22, 또는 Firefox의
  // 'NS_ERROR_DOM_QUOTA_REACHED') 공통적으로 "용량 초과"를 뜻하는 신호들을
  // 한 곳에서 판정한다.
  function isQuotaExceededError(e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || /quota/i.test(e.message || '');
  }

  // 저장 실패마다 매번 토스트를 띄우면(특히 자동 저장이 잦은 화면에서) 오히려
  // 성가시므로, 같은 세션에서는 한 번만 안내한다.
  let quotaWarningShown = false;
  function notifyQuotaExceeded() {
    if (quotaWarningShown) return;
    quotaWarningShown = true;
    showToast('저장 공간이 가득 찼습니다. 오래된 완료 업무를 보관함으로 정리하거나 자동백업을 확인해주세요.');
  }

  // IndexedDB/localStorage 두 저장소 모두 실패해서 "지금 이 변경사항이 실제로
  // 저장되지 않은" 진짜 위험한 상황일 때 부른다. 토스트만으로는 놓치기 쉬우므로
  // 모달로 확실히 알리고, 그 자리에서 바로 JSON 백업을 받을 수 있게 한다.
  // 세션 중 반복 실패해도 모달 자체는 한 번만 열되(작업을 방해하지 않도록),
  // 그 이후에는 토스트로 계속 알린다.
  let storageFailureModalShown = false;
  function notifyStorageFailure() {
    if (storageFailureModalShown) {
      showToast('저장에 실패했습니다. 데이터 유실을 막으려면 JSON 백업을 받아두세요.');
      return;
    }
    storageFailureModalShown = true;
    try {
      openStorageFailureModal();
    } catch (e) {
      // 모달 관련 함수가 아직 로드되지 않은 극히 이례적인 경우를 대비한 최후 폴백
      console.error('저장 실패 모달을 여는 중 오류:', e);
      showToast('저장에 실패했습니다. 데이터 유실을 막으려면 JSON 백업을 받아두세요.');
    }
  }

  function openStorageFailureModal() {
    removeExistingModal();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('⚠️', '저장 실패 - 저장 공간을 확인해주세요')}
        <p style="font-size:13px; color:var(--text); line-height:1.7; margin-bottom:16px;">
          브라우저 저장 공간이 가득 차서 방금 변경한 내용이 저장되지 못했을 수 있습니다.
          데이터가 유실되지 않도록 <strong>지금 JSON 백업 파일을 내려받아 두는 것</strong>을 권장합니다.<br><br>
          완료된 지 오래된 업무는 '보관함'으로 자동 정리되어 공간을 조금씩 되찾을 수 있습니다.
          그래도 계속 문제가 생기면 관리 도구의 "🧹 데이터 초기화"나 보관함에서 오래된
          업무를 직접 삭제해 공간을 더 확보해주세요.
        </p>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="storage-fail-close">닫기</button>
            <button type="button" class="btn-primary" id="storage-fail-export">📥 지금 JSON으로 백업</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector('#storage-fail-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
    overlay.querySelector('#storage-fail-export').onclick = async () => {
      if (typeof exportToJson === 'function') await exportToJson();
      closeModal(overlay);
    };
  }

  function idbDelete(key) {
    return openKvDb().then(db => new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(IDB_KV_STORE, 'readwrite');
        tx.objectStore(IDB_KV_STORE).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      } catch (e) { reject(e); }
    }));
  }

  // 최초 실행 시 1회만: 기존 localStorage에 남아있던 이 앱의 데이터를
  // IndexedDB로 옮기고, 옮긴 항목은 localStorage에서 지워서 용량을 되찾는다.
  // (여러 곳에서 동시에 호출돼도 실제 마이그레이션은 한 번만 실행되도록 캐시)
  let migrationPromise = null;
  function migrateLocalStorageToIdb() {
    if (migrationPromise) return migrationPromise;
    migrationPromise = (async () => {
      try {
        const already = await idbGet(LS_MIGRATION_FLAG_KEY);
        if (already) return;
        let migrated = 0;
        let failed = 0;
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf('billing-board-') === 0) keys.push(k);
        }
        for (const key of keys) {
          try {
            const val = localStorage.getItem(key);
            if (val === null) continue;
            await idbSet(key, val);
            localStorage.removeItem(key); // 이관 성공한 것만 지워서 실패 시 데이터 유실 방지
            migrated++;
          } catch (e) {
            failed++;
            console.error(`localStorage → IndexedDB 이관 실패 (key: ${key}):`, e);
          }
        }
        await idbSet(LS_MIGRATION_FLAG_KEY, JSON.stringify({ done: true, migratedAt: Date.now(), migrated, failed }));
        if (migrated > 0) console.info(`localStorage 데이터 ${migrated}건을 IndexedDB로 이관했습니다.`);
      } catch (e) {
        console.error('localStorage → IndexedDB 마이그레이션 중 오류(다음 접속 시 재시도됨):', e);
      }
    })();
    return migrationPromise;
  }

  // 오프라인 중 저장 시도마다 매번 토스트를 띄우면 성가시므로 온라인으로
  // 돌아올 때까지 한 번만 안내한다(quotaWarningShown과 동일한 패턴).
  let offlineSaveWarningShown = false;
  window.addEventListener('online', () => { offlineSaveWarningShown = false; });

  // Design Ref: pwa-offline-support §2.0(Option B)/§7. 이 앱의 모든 업무
  // 데이터 쓰기는 예외 없이 safeStorage.set/delete를 거치므로, 개별
  // 모달/버튼을 하나하나 막는 대신 이 한 곳에서만 오프라인 저장을
  // 차단한다. 차단 범위는 "실제 업무 데이터"를 이미 정의해둔
  // ENCRYPTED_COLLECTION_KEYS를 그대로 재사용한다(배너 dismiss 같은 UI
  // 상태값은 오프라인에서도 그대로 저장되게 두어도 무해함).
  function isOfflineWriteBlocked(key) {
    if (typeof isAppOffline === 'undefined' || !isAppOffline) return false;
    if (!ENCRYPTED_COLLECTION_KEYS.includes(key)) return false;
    if (!offlineSaveWarningShown) {
      offlineSaveWarningShown = true;
      showToast('오프라인 상태에서는 데이터를 저장할 수 없습니다. 온라인 상태가 되면 다시 시도해주세요.');
    }
    return true;
  }

  const safeStorage = {
    get: async function(key) {
      // 2026-08-09: "서버 없이(모드 B)"에서는 IndexedDB/localStorage 대신
      // 사용자가 고른 폴더의 파일 하나로 라우팅한다(js/04l-local-mode-storage.js).
      // 여기 한 곳만 분기해두면 기존 load*/save* 함수는 전혀 손댈 필요가 없다.
      if (appMode === 'local') return localModeStorageGet(key);
      try {
        if (window.storage && typeof window.storage.get === 'function') {
          try {
            const res = await window.storage.get(key, false);
            return res ? res.value : null;
          } catch (e) { /* artifact storage 실패 시 아래 IndexedDB로 폴백 */ }
        }
        if (window.indexedDB) {
          try {
            await migrateLocalStorageToIdb();
            const val = await idbGet(key);
            if (val !== null && val !== undefined) return val;
            // 이관 도중 문제로 아직 옮겨지지 않은 값이 남아있을 수 있으니 마지막 안전망으로 확인
            return localStorage.getItem(key);
          } catch (e) {
            console.error('IndexedDB 읽기 실패, localStorage로 폴백합니다:', e);
            try { return localStorage.getItem(key); } catch (e2) { return null; }
          }
        }
        return localStorage.getItem(key);
      } catch (e) {
        return null;
      }
    },
    set: async function(key, val) {
      if (appMode === 'local') return localModeStorageSet(key, val);
      if (isOfflineWriteBlocked(key)) return false;
      try {
        if (window.storage && typeof window.storage.set === 'function') {
          try {
            const res = await window.storage.set(key, val, false);
            if (res) return true;
          } catch (e) { /* artifact storage 실패 시 아래 IndexedDB로 폴백 */ }
        }
        if (window.indexedDB) {
          try {
            await idbSet(key, val);
            return true;
          } catch (e) {
            console.error('IndexedDB 쓰기 실패, localStorage로 폴백합니다:', e, isQuotaExceededError(e) ? '(용량 초과로 추정)' : '');
            try {
              localStorage.setItem(key, val);
              return true;
            } catch (e2) {
              // IndexedDB와 localStorage 폴백까지 전부 실패 - 진짜로 이 항목이
              // 저장되지 않은 상태이므로, 데이터 유실을 막기 위해 모달로 확실히 알린다.
              console.error('localStorage 폴백 저장도 실패했습니다(용량 초과 가능성):', e2);
              notifyStorageFailure();
              return false;
            }
          }
        }
        try {
          localStorage.setItem(key, val);
          return true;
        } catch (e) {
          console.error('localStorage 저장 실패(용량 초과 가능성):', e);
          notifyStorageFailure();
          return false;
        }
      } catch (e) {
        console.error('safeStorage.set 예상치 못한 오류:', e);
        notifyStorageFailure();
        return false;
      }
    },
    delete: async function(key) {
      if (appMode === 'local') return localModeStorageDelete(key);
      if (isOfflineWriteBlocked(key)) return;
      try {
        if (window.storage && typeof window.storage.delete === 'function') {
          try { await window.storage.delete(key, false); } catch (e) {}
        }
        if (window.indexedDB) {
          try { await idbDelete(key); } catch (e) { console.error('IndexedDB 삭제 실패:', e); }
        }
        try { localStorage.removeItem(key); } catch (e) {}
      } catch (e) {}
    }
  };

  // ── 서버 동기화 디바운스(backlog.md 잔여 구현 2번, 2026-08-09) ──────────
  // syncXToServer()는 diff 없이 매번 활성 목록 전체를 순차 PUT한다(진짜
  // diff는 손대는 범위가 커서 이번엔 보류 - docs 참고). 그 대신 짧은 시간
  // 안에 여러 번 저장되면(모달 연타 저장, 일괄 처리, 드래그로 여러 카드
  // 연속 이동 등) 마지막 한 번만 실제로 서버에 쏘도록 묶어서 중복 전송만
  // 줄인다 - 저장 자체(로컬)는 각 save*()가 항상 즉시 수행하므로 디바운스는
  // 서버 동기화에만 영향을 주고 로컬 데이터 정합성과는 무관하다.
  // key -> { timer, fn } - 대기 중인 동기화를 탭 숨김 시 즉시 흘려보내기
  // 위해 fn도 같이 기억해둔다(아래 flushPendingSyncs 참고).
  // 2026-08-10: 실패해도 console.error만 남기고 넘어가던 것에 더해, 상태가
  // 바뀔 때만(성공↔실패 전환 시점) syncHasPendingFailure를 갱신하고 render()해
  // 09-render-core.js의 상시 배너로 사용자에게도 보이게 한다("저장됨"으로
  // 착각한 채 다른 기기와 데이터가 어긋나는 걸 방지).
  function _runQueuedSync(key, fn) {
    return fn().then(() => {
      if (syncHasPendingFailure) { syncHasPendingFailure = false; render(); }
    }).catch(e => {
      console.error(`${key} 서버 동기화 실패(로컬 저장은 정상):`, e);
      if (!syncHasPendingFailure) { syncHasPendingFailure = true; render(); }
    });
  }

  // 동시편집 충돌 감지(경고만, 자동 병합은 하지 않음 - 2026-08-10 안정성 재점검,
  // 사용자 확인). syncXToServer()(js/04e~04i.js)는 diff 없이 로컬 배열 전체를
  // 순서대로 PUT하는데, 그 사이 다른 탭/기기가 같은 계정으로 먼저 바꿔놓은
  // 값을 조용히 덮어쓸 수 있었다. push 직전에 가져온 서버 최신 상태
  // (freshRemoteRows)를 마지막으로 확인해둔 스냅샷(lastSnapshot - PUT 응답으로
  // 그때그때 최신화됨)과 비교해서, 그 사이 달라진 id 중 지금 다시 덮어쓰려는
  // 게 있으면 경고만 한다(실제 병합/차단은 하지 않음 - 자동 병합 UI는 범위 밖).
  function warnIfSyncOverwroteRemoteChanges(resourceLabel, freshRemoteRows, localRows, lastSnapshot) {
    const localIds = new Set(localRows.map(r => r.id));
    const conflictIds = [];
    for (const remoteRow of freshRemoteRows) {
      if (!localIds.has(remoteRow.id)) continue; // 지금 다시 push할 대상이 아니면 무관
      const prevSeen = lastSnapshot.get(remoteRow.id);
      if (prevSeen && JSON.stringify(remoteRow) !== JSON.stringify(prevSeen)) conflictIds.push(remoteRow.id);
    }
    if (conflictIds.length > 0) {
      showToast(`${resourceLabel} ${conflictIds.length}건이 다른 곳에서 변경된 뒤 지금 저장으로 덮어써졌을 수 있습니다(개발자 콘솔 참고)`);
      console.warn(`${resourceLabel} 동기화 충돌 가능성(다른 곳 변경을 덮어씀):`, conflictIds);
    }
  }

  const _syncDebounceState = {};
  function debouncedSync(key, fn, delayMs = 800) {
    clearTimeout(_syncDebounceState[key] && _syncDebounceState[key].timer);
    const timer = setTimeout(() => {
      delete _syncDebounceState[key];
      _runQueuedSync(key, fn);
    }, delayMs);
    _syncDebounceState[key] = { timer, fn };
  }

  // 디바운스 대기 중(최대 800ms) 탭을 닫거나 전환하면 그 마지막 변경분이
  // 서버로 못 나간 채 남을 수 있다 - 다음에 다른 기기에서 pull하면 이
  // 안 나간 로컬 변경을 조용히 덮어써버리는 데이터 유실로 이어진다.
  // visibilitychange(hidden)는 beforeunload보다 모바일 브라우저에서 훨씬
  // 안정적으로 발생하므로(iOS Safari 등에서 beforeunload가 아예 안 뜨는
  // 경우가 있음) 이걸로 대기 중인 동기화를 즉시 발사한다(완료까지 보장은
  // 못 하지만 대기 시간을 최대한 줄여 유실 확률을 낮춘다).
  function flushPendingSyncs() {
    Object.keys(_syncDebounceState).forEach(key => {
      const { timer, fn } = _syncDebounceState[key];
      clearTimeout(timer);
      delete _syncDebounceState[key];
      _runQueuedSync(key, fn);
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingSyncs();
  });

  // 잠금(js/04b-crypto-lock.js)이 걸려있지 않은 설정값들 - 앱 셸/툴바를
  // 그리는 데 필요하고 민감도가 낮아, 비밀번호 확인 전에도 항상 먼저 불러온다.
  async function loadNonSensitiveSettings() {
    await Promise.all([
      loadHeaderTitles(),
      loadTypes(),
      loadGcalEmbedUrl(),
      loadExportDirHandle(),
      loadCompletionStampEnabled(),
      loadBoardCardViewMode(),
      loadTooltipsEnabled(),
      loadDarkModeEnabled(),
      loadQrShareEnabled(),
      loadNoticeBannerDismissed(),
      loadGoogleOAuthClientId(),
      loadGoogleCalendarAccount(),
      loadGoogleCalendarSyncEnabled(),
      loadPptReportPersona(),
      loadReportConfig(),
      loadOllamaConfig(),
      loadAiProviderConfig(),
      seedDefaultPptTemplatesIfNeeded()
    ]);
  }

  // loadSensitiveCollectionsAndFinish()의 반대 짝(lock-memory-clear,
  // 2026-08-04) — forceRelock() 전용. 잠금 화면이 떠도 이미 복호화된 이
  // 7개 배열이 메모리에 그대로 남아 DevTools 콘솔로 원문 조회가 가능하던
  // gap을 메운다(docs/03-analysis/gemini-security-diagnostic-report.md 2절
  // 참고, Playwright로 재현 확인됨). 배열 레퍼런스 자체를 새 배열로 바꾸지
  // 않고 length=0으로 비우는 이유: 다른 모듈이 이미 이 배열을 클로저로
  // 들고 있을 가능성을 배제할 수 없어, 참조 재할당보다 같은 배열 객체를
  // 비우는 쪽이 더 안전하다(render()가 잠금 중엔 이 배열을 아예 읽지
  // 않으므로 화면에는 영향 없음).
  function clearSensitiveCollections() {
    tasks.length = 0;
    archivedTasks.length = 0;
    requests.length = 0;
    claims.length = 0;
    monthlyTasks.length = 0;
    adhocTasks.length = 0;
    completionLog.length = 0;
    learnedPhrases.length = 0;
    dataReady = false;
  }

  // 암호화된(또는 잠금이 없는 브라우저에선 그냥 평문) 9개 민감 컬렉션을
  // 불러오고 앱을 렌더링한다. 잠금이 없으면 initData()가 바로 호출하고,
  // 잠금이 있으면 04b-crypto-lock.js의 잠금 해제 성공 콜백이 호출한다.
  // (2026-08-05 재검토 - loadAnonymizeTerms/loadReportPrompts는 원래
  // loadNonSensitiveSettings()에 있었는데, 2026-08-04 보안 재점검에서 이
  // 둘의 저장 함수가 encryptString/decryptString을 거치도록 바뀌면서
  // decryptString이 encryptionKey 없이는 'LOCKED'를 던지게 됨 - 그런데
  // loadNonSensitiveSettings()는 잠금 해제 "이전"에 호출되므로, 매번
  // 페이지 로드마다 이 두 컬렉션이 조용히 빈 값으로 리셋되고 잠금 해제
  // 후에도 다시 로드되지 않는 회귀가 있었다(실제 데이터는 저장소에
  // 안전하게 남아있지만 화면/메모리에는 영영 반영되지 않음 - Playwright로
  // 재현 확인). 이제 암호화 대상이 됐으니 다른 9개와 같은 시점(잠금 해제
  // 후)에 로드하도록 이동해서 바로잡았다.)
  // 9개 민감 컬렉션을 메모리에 불러오기만 하고 dataReady/render()는 건드리지
  // 않는다 - 계정 없음 게이트(needsInitialPasswordSetup, js/04e-account-screens.js)가
  // 회원가입 완료 전에 기존 로컬 데이터를 먼저 메모리에 채워둬야 하기 때문이다
  // (그래야 가입 직후 completeLogin()의 syncTasksToServer() 등이 빈 배열이
  // 아니라 이 브라우저에 있던 실제 데이터를 서버로 올린다) - loadSensitiveCollectionsAndFinish()에서 분리했다.
  async function loadSensitiveCollections() {
    await Promise.all([
      loadTasks(),
      loadArchivedTasks(),
      loadRequests(),
      loadClaims(),
      loadSchedule(),
      loadAdhocTasks(),
      loadCompletionLog(),
      loadGeminiApiKey(),
      loadAnonymizeTerms(),
      loadReportPrompts(),
      loadLearnedPhrases(),
      loadArchivedRequests(),
      loadArchivedClaims(),
      loadArchivedAdhocTasks()
    ]);
    const archivedCount = archiveOldCompletedTasks();
    if (archivedCount > 0) {
      await Promise.all([
        saveTasks(), saveArchivedTasks(),
        saveRequests(), saveArchivedRequests(),
        saveClaims(), saveArchivedClaims(),
        saveAdhocTasks(), saveArchivedAdhocTasks()
      ]);
    }
  }

  async function loadSensitiveCollectionsAndFinish() {
    await loadSensitiveCollections();
    dataReady = true;
    render();
    runAutoBackupIfNeeded();
    checkStorageQuota();
    // 연동 설정이 이미 저장되어 있고 자동 동기화가 켜져 있다면, 페이지를
    // 새로고침해도(브라우저를 새로 열지 않는 한) 별도 클릭 없이 폴링을 재개한다.
    // 단, access token은 메모리에만 있어 새로고침 시 사라지므로 실제로는 조용한
    // 재인증(prompt:'none')이 먼저 성공해야 폴링이 의미가 있다 - 그 흐름은
    // js/34-modal-gcal-sync.js의 resumeGoogleCalendarSyncIfEnabled()가 담당한다.
    if (typeof resumeGoogleCalendarSyncIfEnabled === 'function') resumeGoogleCalendarSyncIfEnabled();
  }

  async function initData() {
    // 2026-08-10: local.html(로컬)/server.html(서버)로 메인페이지 자체가
    // 분리되면서, 어느 모드인지는 더 이상 localStorage에 저장된 선택값이
    // 아니라 어느 파일을 열었는지로 고정된다(FIXED_APP_MODE, 각 HTML head
    // 최상단 인라인 스크립트 참고).
    appMode = FIXED_APP_MODE;
    restoreLockoutState(); // js/04b-crypto-lock.js - F5 새로고침으로 브루트포스 잠금이 풀리지 않도록(2026-08-10)

    if (appMode === 'local') {
      const gotHandle = await tryRestoreLocalModeDirHandle(); // js/04l-local-mode-storage.js
      if (!gotHandle) { render(); return; } // 폴더 선택 화면(권한 재확인 실패 - 수동 재선택 필요)
      try {
        await loadLocalModeStore();
      } catch (e) {
        // 파일이 없는 것(정상 최초 진입)은 readLocalModeStoreFile()이 이미
        // 빈 저장소로 처리한다 - 여기 걸리는 건 진짜 읽기 실패(권한/손상)뿐이라,
        // "빈 폴더"로 조용히 넘겨서 사용자가 새 비밀번호로 기존 데이터를
        // 덮어쓰게 두지 않고 폴더 선택 화면으로 되돌려 다시 시도하게 한다.
        console.error('로컬 모드 폴더 읽기 실패:', e);
        localModeDirHandle = null;
        showToast('폴더의 데이터를 읽지 못했습니다. 폴더를 다시 선택해주세요.');
        render();
        return;
      }
      loadLocalModeSession(); // needsInitialPasswordSetup/encryptionLocked/encryptionEnabled 세팅(js/04m-local-mode-screens.js)
      await loadNonSensitiveSettings(); // safeStorage가 이미 로컬 폴더로 라우팅되므로 손댈 필요 없이 그대로 재사용

      if (encryptionLocked) {
        // FR-11과 동일한 세션 재개 - 서버 호출이 없다는 점만 다르다.
        const resumed = await tryResumeSessionFromStorage();
        if (resumed) { await loadSensitiveCollectionsAndFinish(); return; }
        render(); // 로컬 로그인 화면
        return;
      }
      if (needsInitialPasswordSetup) {
        render(); // 로컬 최초 설정(비밀번호+복구코드) 화면
        return;
      }
      await loadSensitiveCollectionsAndFinish();
      return;
    }

    // ── 모드 A(서버) - 기존 흐름 그대로 ──────────────────────────────
    // 2026-08-09: 계정 시스템(js/04c~e)이 로컬 전용 잠금을 대체 - 이 브라우저에
    // 캐시된 계정이 있는지만 확인한다(비밀번호 불필요).
    await loadAccountSession();
    await loadNonSensitiveSettings();
    await detectLegacyLock(); // js/04k-migrate-legacy-lock.js - legacyLockDetected 세팅

    if (encryptionLocked) {
      // FR-11: 같은 탭에서 30분 이내 재진입이면 sessionStorage에 남아있는
      // DEK로 비밀번호 재입력 없이 바로 재개한다(js/04b-crypto-lock.js).
      const resumed = await tryResumeSessionFromStorage();
      if (resumed) {
        await loadSensitiveCollectionsAndFinish();
        try {
          await Promise.all([
            syncTasksFromServer(), syncRequestsFromServer(), syncClaimsFromServer(),
            syncAdhocTasksFromServer(), syncMonthlyTasksFromServer(),
            syncUserSettingsFromServer(), syncCompletionLogFromServer(),
          ]);
        } catch (e) { console.error('세션 재개 후 동기화 실패:', e); }
        return;
      }
      // 민감 데이터는 아직 안 건드리고 재인증 화면만 그린다. 나머지는 사용자가
      // 비밀번호를 입력해 completeLogin()이 이어받는다(js/04e-account-screens.js).
      render();
      return;
    }

    // 이 브라우저에 캐시된 계정이 없으면 로그인/가입 화면을 강제한다. 기존
    // 로컬 데이터가 있을 수 있으므로 먼저 메모리에 로드해두고(dataReady는
    // 아직 세우지 않음) 게이트 화면을 그린다 - 가입 성공 시 completeLogin()이
    // 이 데이터를 그대로 서버에 올린다(syncTasksToServer).
    if (needsInitialPasswordSetup) {
      if (legacyLockDetected && !legacyMigrationPending) {
        // 예전 데이터가 있으면 마이그레이션 화면부터 - 지금 loadSensitiveCollections()를
        // 부르면 아직 키가 없는(혹은 새 계정 생성 전) 컨텍스트로 예전
        // 암호문을 열려다 실패해 빈 배열로 조용히 덮어써 버린다(각 load*()의
        // try/catch 폴백). 실제 로드는 비밀번호 확인 후
        // decryptLegacyCollectionsInMemory()가 담당한다(js/04k-migrate-legacy-lock.js).
        render();
        return;
      }
      await loadSensitiveCollections();
      render();
      return;
    }

    await loadSensitiveCollectionsAndFinish();
  }

  async function loadGcalEmbedUrl() {
    try {
      const val = await safeStorage.get(GCAL_EMBED_KEY);
      gcalEmbedUrl = val || '';
    } catch (e) {
      gcalEmbedUrl = '';
    }
  }

  async function saveGcalEmbedUrl() {
    try {
      await safeStorage.set(GCAL_EMBED_KEY, gcalEmbedUrl);
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {
      // 설정 저장 실패는 조용히 무시
    }
  }

  // 2026-08-07: Gemini API 키 저장(loadGeminiApiKey/saveGeminiApiKey)을 대체.
  // Ollama 서버 주소/모델명은 이 브라우저(이 PC)에만 저장되고 saveAllDataToLocalFile()이
  // 만드는 공유 백업/동기화 JSON에는 절대 포함되지 않는다(팀원끼리 파일을
  // 공유해도 서로의 서버 설정이 새어나가지 않음). API 키와 달리 유출돼도
  // 그 자체로 과금/오남용될 위험이 없는 순수 설정값이므로 암호화하지 않고
  // (다른 8개 민감 컬렉션과 달리 encryptString/decryptString을 거치지 않음)
  // 잠금 해제 여부와 무관하게 항상 로드되는 loadNonSensitiveSettings에서 호출한다.
  async function loadOllamaConfig() {
    try {
      const endpointVal = await safeStorage.get(OLLAMA_ENDPOINT_KEY);
      ollamaEndpoint = (endpointVal === null || endpointVal === undefined || endpointVal === '')
        ? OLLAMA_DEFAULT_ENDPOINT : endpointVal;
    } catch (e) {
      ollamaEndpoint = OLLAMA_DEFAULT_ENDPOINT;
    }
    try {
      const modelVal = await safeStorage.get(OLLAMA_MODEL_KEY);
      ollamaModel = (modelVal === null || modelVal === undefined || modelVal === '')
        ? OLLAMA_DEFAULT_MODEL : modelVal;
    } catch (e) {
      ollamaModel = OLLAMA_DEFAULT_MODEL;
    }
  }

  async function saveOllamaConfig() {
    try {
      await safeStorage.set(OLLAMA_ENDPOINT_KEY, ollamaEndpoint);
      await safeStorage.set(OLLAMA_MODEL_KEY, ollamaModel);
    } catch (e) {
      showToast('Ollama 설정 저장 중 오류가 발생했습니다.');
    }
  }

  // 2026-08-08: 어느 AI 공급자(Ollama/Gemini)를 쓸지 + Gemini 모델명 - 둘 다
  // 비밀값이 아닌 순수 설정값이라 Ollama 서버 주소/모델명과 동일하게 암호화
  // 없이 잠금 해제 여부와 무관하게 항상 로드된다.
  async function loadAiProviderConfig() {
    // local-privacy.html 전용(PRIVACY_LOCKED_MODE=true) - 이 브라우저의
    // localStorage에 다른 페이지(local.html 등, 같은 origin이라 저장소가
    // 공유됨)에서 저장해둔 'gemini'/'ollama' 값이 남아있어도 무시하고 항상
    // 'ondevice'로 고정한다. 이게 없으면 프라이버시 전용 페이지를 열어도
    // 예전에 다른 페이지에서 저장한 값이 조용히 되살아나 "외부 연결 없음"
    // 보장이 깨질 수 있다. geminiApiKey/ollamaEndpoint 등은 이 함수가 원래도
    // 안 건드리는 값이라(각각 loadGeminiApiKey()/loadOllamaConfig()가 별도
    // 시점에 로드) 여기서도 그대로 안 건드린다 - 어차피 aiProvider가
    // 'ondevice'로 고정되면 AI 설정 화면도 그 값들을 노출하지 않는다
    // (js/28-ai-summary.js openAiSettingsModal 참고).
    if (typeof PRIVACY_LOCKED_MODE !== 'undefined' && PRIVACY_LOCKED_MODE) {
      aiProvider = 'ondevice';
      try {
        const modelVal = await safeStorage.get(GEMINI_MODEL_KEY);
        geminiModel = (modelVal === null || modelVal === undefined || modelVal === '')
          ? GEMINI_DEFAULT_MODEL : modelVal;
      } catch (e) {
        geminiModel = GEMINI_DEFAULT_MODEL;
      }
      return;
    }
    try {
      const val = await safeStorage.get(AI_PROVIDER_KEY);
      // 저장된 값이 유효한 공급자 중 하나면 그대로 쓰고, 저장된 적이 없을 때만
      // (신규 설치) 기본값을 적용한다 - 예전엔 'gemini'가 아니면 무조건
      // AI_PROVIDER_DEFAULT로 되돌렸는데, 그때는 기본값이 'ollama'라 우연히
      // 문제가 없었을 뿐이다(온디바이스 추가로 기본값이 'ondevice'로 바뀌면서,
      // 이미 'ollama'를 저장해둔 기존 사용자가 다음 로드 때 조용히 온디바이스로
      // 바뀌어버리는 회귀가 생길 뻔했다).
      aiProvider = (val === 'gemini' || val === 'ollama' || val === 'ondevice') ? val : AI_PROVIDER_DEFAULT;
    } catch (e) {
      aiProvider = AI_PROVIDER_DEFAULT;
    }
    try {
      const modelVal = await safeStorage.get(GEMINI_MODEL_KEY);
      geminiModel = (modelVal === null || modelVal === undefined || modelVal === '')
        ? GEMINI_DEFAULT_MODEL : modelVal;
    } catch (e) {
      geminiModel = GEMINI_DEFAULT_MODEL;
    }
  }

  async function saveAiProviderConfig() {
    try {
      await safeStorage.set(AI_PROVIDER_KEY, aiProvider);
      await safeStorage.set(GEMINI_MODEL_KEY, geminiModel);
    } catch (e) {
      showToast('AI 공급자 설정 저장 중 오류가 발생했습니다.');
    }
  }

  // Gemini API 키는 이 브라우저(이 PC)에만 저장됨. saveAllDataToLocalFile()이 만드는
  // 공유 백업/동기화 JSON에는 절대 포함되지 않으므로, 팀원끼리 파일을 공유해도
  // 서로의 API 키가 새어나가지 않는다. 마스터 비밀번호 잠금이 켜진 브라우저에서는
  // 다른 민감 컬렉션과 동일하게 encryptString/decryptString을 거친다 - 그래서 이
  // 함수는 loadNonSensitiveSettings가 아니라 loadSensitiveCollectionsAndFinish에서,
  // 잠금 해제 이후에만 호출된다.
  async function loadGeminiApiKey() {
    try {
      const val = await decryptString(await safeStorage.get(GEMINI_API_KEY_KEY));
      geminiApiKey = val || '';
    } catch (e) {
      geminiApiKey = '';
    }
  }

  async function saveGeminiApiKey() {
    try {
      await safeStorage.set(GEMINI_API_KEY_KEY, await encryptString(geminiApiKey));
    } catch (e) {
      showToast('API 키 저장 중 오류가 발생했습니다.');
    }
  }

  // null/undefined(=한 번도 저장된 적 없음)일 때만 기본 샘플로 채우고 그대로
  // 저장한다 - loadSchedule()의 DEFAULT_MONTHLY_TASKS 시딩과 동일한 패턴.
  // 사용자가 나중에 일부러 빈 문자열로 지워서 저장하면 그 값('')은 null이
  // 아니므로 다음 로드 때 다시 채워지지 않는다.
  async function loadPptReportPersona() {
    try {
      const val = await safeStorage.get(PPT_REPORT_PERSONA_KEY);
      if (val === null || val === undefined) {
        pptReportPersonaPrompt = PPT_REPORT_PERSONA_DEFAULT;
        await savePptReportPersona();
      } else {
        pptReportPersonaPrompt = val;
      }
    } catch (e) {
      pptReportPersonaPrompt = PPT_REPORT_PERSONA_DEFAULT;
    }
  }
  async function savePptReportPersona() {
    try {
      await safeStorage.set(PPT_REPORT_PERSONA_KEY, pptReportPersonaPrompt);
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {}
  }

  // 2026-08-04 보안 재점검: 고객사/담당자 실명 목록이라 마스터 비밀번호
  // 암호화 대상(ENCRYPTED_COLLECTION_KEYS)에서 빠져 평문 저장되던 gap을 메움
  // (encryptionEnabled가 꺼져 있으면 encryptString/decryptString은 그대로
  // 통과시키므로 잠금 미설정 브라우저의 기존 동작은 바뀌지 않는다).
  async function loadAnonymizeTerms() {
    try {
      const val = await decryptString(await safeStorage.get(ANONYMIZE_TERMS_KEY));
      const parsed = val ? JSON.parse(val) : [];
      anonymizeTerms = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      anonymizeTerms = [];
    }
  }
  async function saveAnonymizeTerms() {
    try {
      await safeStorage.set(ANONYMIZE_TERMS_KEY, await encryptString(JSON.stringify(anonymizeTerms)));
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {}
  }

  // 프롬프트 5슬롯(js/33-modal-ppt-report.js, ppt-report-revamp) - 기존
  // "나만의 프롬프트"(자유 개수)를 대체. 항상 5개 고정 - 저장된 값이 5개보다
  // 적거나(마이그레이션 이전 상태) 순서가 어긋나 있어도 slot 번호 기준으로
  // 재배열해 항상 길이 5의 배열을 만든다.
  // 2026-08-04 보안 재점검: 사용자가 자유 텍스트로 업무 맥락을 적어둘 수
  // 있는 프롬프트 내용이라 마스터 비밀번호 암호화 대상에서 빠져 평문
  // 저장되던 gap을 메움(loadAnonymizeTerms와 동일한 이유).
  async function loadReportPrompts() {
    try {
      const val = await decryptString(await safeStorage.get(REPORT_PROMPTS_KEY));
      const parsed = val ? JSON.parse(val) : [];
      const bySlot = {};
      (Array.isArray(parsed) ? parsed : []).forEach(p => {
        if (p && p.slot >= 1 && p.slot <= REPORT_PROMPT_SLOTS) bySlot[p.slot] = p;
      });
      reportPrompts = [];
      for (let i = 1; i <= REPORT_PROMPT_SLOTS; i++) {
        reportPrompts.push(bySlot[i] || { slot: i, name: '', content: '', updatedAt: '' });
      }
    } catch (e) {
      reportPrompts = Array.from({ length: REPORT_PROMPT_SLOTS }, (_, i) => ({ slot: i + 1, name: '', content: '', updatedAt: '' }));
    }
  }
  async function saveReportPrompts() {
    try {
      await safeStorage.set(REPORT_PROMPTS_KEY, await encryptString(JSON.stringify(reportPrompts)));
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {}
  }

  // ── 문구 학습 관리(js/26f-modal-phrases.js, js/35b-phrase-autocomplete.js) ──
  // 사용자가 등록해둔 자주 쓰는 문구 목록. 각 항목은
  // { id, text, updatedAt } 형태이며 등록/수정/삭제는 관리 모달에서,
  // 자동완성 추천은 phrase-autocomplete.js에서 이 배열을 그대로 참조한다.
  // REPORT_PROMPTS_KEY와 동일한 이유로 자유 텍스트라 암호화 대상.
  let learnedPhrases = [];
  async function loadLearnedPhrases() {
    try {
      const val = await decryptString(await safeStorage.get(LEARNED_PHRASES_KEY));
      const parsed = val ? JSON.parse(val) : [];
      learnedPhrases = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      learnedPhrases = [];
    }
  }
  async function saveLearnedPhrases() {
    try { await safeStorage.set(LEARNED_PHRASES_KEY, await encryptString(JSON.stringify(learnedPhrases))); } catch (e) {}
  }

  // 마지막으로 선택한 주간/월간·기간을 모달 재오픈 시 복원(js/33-modal-ppt-report.js).
  async function loadReportConfig() {
    try {
      const val = await safeStorage.get(REPORT_CONFIG_KEY);
      reportConfig = val ? JSON.parse(val) : null;
    } catch (e) {
      reportConfig = null;
    }
  }
  async function saveReportConfig() {
    try { await safeStorage.set(REPORT_CONFIG_KEY, JSON.stringify(reportConfig)); } catch (e) {}
  }

  // ── 캘린더 연동(js/34-modal-gcal-sync.js) 설정값 - 다른 개별 설정과 동일하게
  // safeStorage 하나로만 저장하고, 실패해도 조용히 폴백한다(연동 자체가
  // 선택 기능이라 저장 실패로 앱 전체 흐름을 막을 필요는 없음).
  async function loadGoogleOAuthClientId() {
    try {
      googleOAuthClientId = (await safeStorage.get(GOOGLE_OAUTH_CLIENT_ID_KEY)) || '';
    } catch (e) {
      googleOAuthClientId = '';
    }
  }
  async function saveGoogleOAuthClientId() {
    try { await safeStorage.set(GOOGLE_OAUTH_CLIENT_ID_KEY, googleOAuthClientId); } catch (e) {}
  }

  async function loadGoogleCalendarAccount() {
    try {
      googleCalendarAccountEmail = (await safeStorage.get(GOOGLE_CALENDAR_ACCOUNT_KEY)) || '';
    } catch (e) {
      googleCalendarAccountEmail = '';
    }
  }
  async function saveGoogleCalendarAccount() {
    try { await safeStorage.set(GOOGLE_CALENDAR_ACCOUNT_KEY, googleCalendarAccountEmail); } catch (e) {}
  }

  async function loadGoogleCalendarSyncEnabled() {
    try {
      googleCalendarSyncEnabled = (await safeStorage.get(GOOGLE_CALENDAR_SYNC_ENABLED_KEY)) === '1';
    } catch (e) {
      googleCalendarSyncEnabled = false;
    }
  }
  async function saveGoogleCalendarSyncEnabled() {
    try {
      await safeStorage.set(GOOGLE_CALENDAR_SYNC_ENABLED_KEY, googleCalendarSyncEnabled ? '1' : '0');
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {}
  }

  // Design Ref: docs/02-design/features/completion-stamp-animation.design.md
  // 값이 명시적으로 '0'일 때만 꺼짐 - 값이 없으면(최초 실행) 기본값 On 유지.
  async function loadCompletionStampEnabled() {
    try {
      const val = await safeStorage.get(COMPLETION_STAMP_ENABLED_KEY);
      completionStampEnabled = val !== '0';
    } catch (e) {
      completionStampEnabled = true;
    }
  }

  async function saveCompletionStampEnabled() {
    try {
      await safeStorage.set(COMPLETION_STAMP_ENABLED_KEY, completionStampEnabled ? '1' : '0');
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {
      // 저장 실패해도 이번 세션 동안은 메모리 값(completionStampEnabled)으로 정상 동작
    }
  }

  // Work Board 카드 보기 방식('standard'|'compact') - 값이 없거나 알 수 없는
  // 값이면(최초 실행, 이전 버전 데이터 등) 기본값 'standard'로 안전하게 대체.
  async function loadBoardCardViewMode() {
    try {
      const val = await safeStorage.get(BOARD_CARD_VIEW_MODE_KEY);
      boardCardViewMode = (val === 'compact') ? 'compact' : 'standard';
    } catch (e) {
      boardCardViewMode = 'standard';
    }
  }

  async function saveBoardCardViewMode() {
    try {
      await safeStorage.set(BOARD_CARD_VIEW_MODE_KEY, boardCardViewMode);
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {
      // 저장 실패해도 이번 세션 동안은 메모리 값(boardCardViewMode)으로 정상 동작
    }
  }

  // 커스텀 툴팁(data-tooltip) 표시 여부. 값이 명시적으로 '0'일 때만 꺼짐 -
  // completionStampEnabled와 동일한 패턴(값이 없으면 기본 On 유지). 이 값을
  // 실제로 적용하는 지점은 document.body의 tooltips-off 클래스 하나뿐이라
  // (css/11-misc-components.css가 그 클래스로 :hover 툴팁 표시를 막음),
  // 여기서 로드 직후 바로 body에 반영해서 render() 호출을 기다릴 필요가 없다.
  async function loadTooltipsEnabled() {
    try {
      const val = await safeStorage.get(TOOLTIPS_ENABLED_KEY);
      tooltipsEnabled = val !== '0';
    } catch (e) {
      tooltipsEnabled = true;
    }
    document.body.classList.toggle('tooltips-off', !tooltipsEnabled);
  }

  async function saveTooltipsEnabled() {
    try {
      await safeStorage.set(TOOLTIPS_ENABLED_KEY, tooltipsEnabled ? '1' : '0');
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {
      // 저장 실패해도 이번 세션 동안은 메모리 값(tooltipsEnabled)으로 정상 동작
    }
  }

  // 다크모드 - qrShareEnabled와 동일한 "기본 Off, 명시적 opt-in" 패턴(값이
  // 정확히 '1'일 때만 켜짐). tooltipsEnabled와 달리 로드 직후 document.body에
  // 바로 반영해야 초기 렌더부터 깜빡임 없이 다크모드로 뜬다(css/01-variables.css
  // body.dark-mode, css/13-dark-mode.css가 이 클래스를 보고 색을 바꿈).
  async function loadDarkModeEnabled() {
    try {
      darkModeEnabled = (await safeStorage.get(DARK_MODE_ENABLED_KEY)) === '1';
    } catch (e) {
      darkModeEnabled = false;
    }
    document.body.classList.toggle('dark-mode', darkModeEnabled);
  }

  async function saveDarkModeEnabled() {
    try {
      await safeStorage.set(DARK_MODE_ENABLED_KEY, darkModeEnabled ? '1' : '0');
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {
      // 저장 실패해도 이번 세션 동안은 메모리 값(darkModeEnabled)으로 정상 동작
    }
  }

  // QR 공유 - 값이 명시적으로 '1'일 때만 켜짐(googleCalendarSyncEnabled와 동일한
  // "기본 Off" 패턴). 이 PC 브라우저 전용 설정이라 서버 동기화 대상에는 넣지 않는다.
  async function loadQrShareEnabled() {
    try {
      qrShareEnabled = (await safeStorage.get(QR_SHARE_ENABLED_KEY)) === '1';
    } catch (e) {
      qrShareEnabled = false;
    }
  }

  async function saveQrShareEnabled() {
    try {
      await safeStorage.set(QR_SHARE_ENABLED_KEY, qrShareEnabled ? '1' : '0');
    } catch (e) {
      // 저장 실패해도 이번 세션 동안은 메모리 값(qrShareEnabled)으로 정상 동작
    }
  }

  // 상단 공지 배너 "닫음" 상태 - 실패해도 배너가 조금 더 자주 뜰 뿐이라 조용히 폴백.
  async function loadNoticeBannerDismissed() {
    try {
      const val = await safeStorage.get(NOTICE_BANNER_DISMISSED_KEY);
      noticeBannerDismissed = val === '1';
    } catch (e) {
      noticeBannerDismissed = false;
    }
  }

  async function saveNoticeBannerDismissed() {
    try {
      await safeStorage.set(NOTICE_BANNER_DISMISSED_KEY, noticeBannerDismissed ? '1' : '0');
    } catch (e) {
      // 배너 dismiss 저장 실패는 조용히 무시 (다른 배너들과 동일한 원칙)
    }
  }

  async function saveAllDataToLocalFile() {
    if (!fileHandle) return;
    try {
      // 저장 직전에 디스크 최신본을 한 번 더 확인한다. 마지막으로 내가 읽은 뒤
      // 외부(예: Power Automate 자동 메일 등록)에서 파일이 바뀌었다면, 그 사이
      // 새로 추가된 항목을 병합해서 같이 저장한다. 이걸 안 하면 브라우저가
      // "메모리에 있는 전체 상태"로 매번 파일을 덮어써서, 거의 동시에 외부에서
      // 추가된 항목이 조용히 사라지는 문제(last-write-wins)가 생길 수 있다.
      try {
        const currentFile = await fileHandle.getFile();
        if (currentFile.lastModified > lastFileModifiedTime) {
          const diskText = await currentFile.text();
          if (diskText.trim()) {
            const diskData = JSON.parse(diskText);
            tasks = mergeArraysById(tasks, diskData.tasks);
            requests = mergeArraysById(requests, diskData.requests);
            claims = mergeArraysById(claims, diskData.claims);
            monthlyTasks = mergeArraysById(monthlyTasks, diskData.monthlyTasks);
            adhocTasks = mergeArraysById(adhocTasks, diskData.adhocTasks);
          }
        }
      } catch (mergeErr) {
        // 병합 확인 자체가 실패해도 저장은 계속 진행(최소한 내 변경사항은 지켜야 함)
        console.error('저장 전 병합 확인 실패(무시하고 계속):', mergeErr);
      }

      const allData = {
        headerTitles,
        tasks,
        requests,
        claims,
        monthlyTasks,
        adhocTasks,
        types,
        updatedAt: Date.now()
      };
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(allData, null, 2));
      await writable.close();
      const file = await fileHandle.getFile();
      lastFileModifiedTime = file.lastModified;
    } catch (e) {
      console.error('로컬 파일 쓰기 실패:', e);
    }
  }

  async function checkAndReloadFile(force = false) {
    if (!fileHandle) return;
    // lock-memory-clear(2026-08-04) — 잠금 중엔 외부 동기화 파일이 방금
    // 비운 배열을 다시 채우지 못하게 차단(Design §2.3 참고).
    if (encryptionLocked) return;
    try {
      const file = await fileHandle.getFile();
      if (force || file.lastModified > lastFileModifiedTime) {
        lastFileModifiedTime = file.lastModified;
        const text = await file.text();
        if (!text.trim()) return;
        const data = JSON.parse(text);

        if (data.headerTitles) headerTitles = data.headerTitles;
        if (data.tasks) tasks = data.tasks;
        if (data.requests) requests = data.requests;
        if (data.claims) claims = data.claims;
        if (data.monthlyTasks) monthlyTasks = data.monthlyTasks;
        if (data.adhocTasks) adhocTasks = data.adhocTasks;
        if (data.types) types = data.types.filter(t => t !== '채권·마감');

        // 동기화 파일 자체는 의도적으로 평문(Power Automate 등 외부 도구 호환)이지만,
        // 여기서 이 브라우저의 IndexedDB로 다시 저장할 때는 다른 저장 경로와
        // 동일하게 encryptString()을 거쳐야 한다 - 안 그러면 잠금이 켜져 있어도
        // 이 경로로 들어온 데이터만 조용히 평문으로 남는 구멍이 생긴다.
        await Promise.all([
          safeStorage.set(HEADER_TITLE_KEY, JSON.stringify(headerTitles)),
          safeStorage.set(TASKS_KEY, await encryptString(JSON.stringify(tasks))),
          safeStorage.set(REQUESTS_KEY, await encryptString(JSON.stringify(requests))),
          safeStorage.set(CLAIMS_KEY, await encryptString(JSON.stringify(claims))),
          safeStorage.set(SCHEDULE_KEY, await encryptString(JSON.stringify(monthlyTasks))),
          safeStorage.set(ADHOC_TASKS_KEY, await encryptString(JSON.stringify(adhocTasks))),
          safeStorage.set(TYPES_KEY, JSON.stringify(types))
        ]);

        const activeEl = document.activeElement;
        const isTypingInSearch = activeEl && activeEl.id === 'search-input';
        if (!isTypingInSearch) {
          render();
        }
        if (!force) showToast('파일이 동기화되어 최신 데이터로 업데이트되었습니다.');
      }
    } catch (e) {
      console.error('파일 동기화 읽기 오류:', e);
    }
  }

  setInterval(() => checkAndReloadFile(false), 3000);
  window.addEventListener('focus', () => checkAndReloadFile(false));

  async function selectLocalFile() {
    if (!window.showOpenFilePicker) {
      alert('현재 브라우저는 파일 직접 연결(File System Access API)을 지원하지 않습니다. Edge 또는 Chrome 최신 버전을 사용해주세요.');
      return;
    }
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{
          description: 'JSON Data File',
          accept: { 'application/json': ['.json'] }
        }],
        multiple: false
      });
      fileHandle = handle;
      await checkAndReloadFile(true);
      showToast(`'${fileHandle.name}' 로컬 공유 파일이 연결되었습니다.`);
    } catch (e) {}
  }

  async function loadHeaderTitles() {
    try {
      const val = await safeStorage.get(HEADER_TITLE_KEY);
      if (val) headerTitles = JSON.parse(val);
    } catch (e) {}
  }

  async function saveHeaderTitles() {
    try {
      await safeStorage.set(HEADER_TITLE_KEY, JSON.stringify(headerTitles));
      await saveAllDataToLocalFile();
    } catch (e) {
      showToast('제목 저장 중 오류가 발생했습니다.');
    }
  }

  async function loadTypes() {
    try {
      const val = await safeStorage.get(TYPES_KEY);
      types = val ? JSON.parse(val) : [...DEFAULT_TYPES];
      types = types.filter(t => t !== '채권·마감');
      if (!types.includes('고객요청')) types.push('고객요청');
      if (!types.includes('영업요청')) types.push('영업요청');
      // 2026-08-06 사용자 요청 - "업무추가" 모달의 업무 구분 기본값(형태별로
      // 알아서 골라줌, 19-modal-task.js NEW_ITEM_DEFAULT_CATEGORY 참고)으로
      // 쓸 카테고리가 기존 사용자 데이터에는 없을 수 있어 위 두 줄과 같은
      // 방식으로 없는 것만 채워 넣는다.
      if (!types.includes('사내고객')) types.push('사내고객');
      if (!types.includes('사외고객')) types.push('사외고객');
      if (!types.includes('정기업무')) types.push('정기업무');
      types.sort((a, b) => a.localeCompare(b, 'ko'));
    } catch (e) {
      types = [...DEFAULT_TYPES];
    }
  }

  async function saveTypes() {
    try {
      types.sort((a, b) => a.localeCompare(b, 'ko'));
      await safeStorage.set(TYPES_KEY, JSON.stringify(types));
      await saveAllDataToLocalFile();
      if (accessToken) debouncedSync('user_settings', syncUserSettingsToServer);
    } catch (e) {
      showToast('유형 저장 중 오류가 발생했습니다.');
    }
  }

  // 저장 시점에만 값이 비어있는(''/null/undefined) 필드를 통째로 뺀 사본을
  // 만든다. 원본 tasks/archivedTasks 배열은 절대 건드리지 않으며(런타임 로직은
  // 필드가 항상 존재한다고 가정하므로), 불러올 때는 loadTasks() 등의 기존
  // 정규화 로직(예: link/dueTime 기본값 채우기)이 그대로 빈 값을 되돌려 채운다.
  // 카드 하나당 몇 바이트 안 되지만, 하루 수십 건씩 오래 쌓이면 실제 저장
  // 용량에 꽤 차이가 난다.
  function compactForStorage(obj) {
    const out = {};
    for (const key in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
      const v = obj[key];
      if (v === '' || v === null || v === undefined) continue;
      out[key] = v;
    }
    return out;
  }

  async function loadTasks() {
    try {
      const val = await decryptString(await safeStorage.get(TASKS_KEY));
      tasks = val ? JSON.parse(val) : [];
      tasks.forEach(t => {
        if (!t.priority || !PRIORITIES.includes(t.priority)) t.priority = '보통';
        if (typeof t.link !== 'string') t.link = '';
        if (typeof t.dueTime !== 'string') t.dueTime = '';
        // 아웃룩 메일 드롭(29-email-attach.js)으로 등록된 카드에만 채워지는
        // 필드들. 기존(이 기능 이전) 데이터에는 없으므로 기본값을 채워 넣어
        // 렌더링/모달 코드에서 undefined 참조 오류가 나지 않게 한다.
        if (typeof t.customerType !== 'string') t.customerType = '';
        if (typeof t.mailUrl !== 'string') t.mailUrl = '';
        if (typeof t.mailFrom !== 'string') t.mailFrom = '';
        // Design Ref: docs/02-design/features/email-thread-link.design.md
        if (typeof t.mailMessageId !== 'string') t.mailMessageId = '';
        if (typeof t.parentTaskId !== 'string') t.parentTaskId = '';
      });
    } catch (e) {
      tasks = [];
    }
  }

  // 반환값(success)으로 호출부가 저장 성공 여부를 확인할 수 있다 - 실패해도
  // 호출부가 무조건 "성공" 토스트를 띄우는 것을 막기 위함(2026-08-04 점검).
  async function saveTasks() {
    try {
      const success = await safeStorage.set(TASKS_KEY, await encryptString(JSON.stringify(tasks.map(compactForStorage))));
      await saveAllDataToLocalFile(); // 의도적으로 평문 유지 - Power Automate 등 외부 자동화 호환(04b-crypto-lock.js 상단 주석 참고)
      if (!success) showToast('저장에 실패했습니다. 다시 시도해주세요.');
      // 로컬 저장은 이미 끝났으니 서버 동기화가 실패해도 사용자에게 "저장 실패"로
      // 보이면 안 된다 - best-effort로 조용히 시도만 한다(오프라인 대응).
      if (accessToken) debouncedSync('tasks', syncTasksToServer);
      return success;
    } catch (e) {
      console.error('saveTasks 실패:', e);
      showToast('저장 중 오류가 발생했습니다.');
      return false;
    }
  }

  async function loadArchivedTasks() {
    try {
      const val = await decryptString(await safeStorage.get(ARCHIVED_TASKS_KEY));
      archivedTasks = val ? JSON.parse(val) : [];
    } catch (e) {
      archivedTasks = [];
    }
  }

  async function saveArchivedTasks() {
    try {
      const success = await safeStorage.set(ARCHIVED_TASKS_KEY, await encryptString(JSON.stringify(archivedTasks.map(compactForStorage))));
      if (!success) showToast('보관함 저장에 실패했습니다. 다시 시도해주세요.');
    } catch (e) {
      console.error('saveArchivedTasks 실패:', e);
      showToast('보관함 저장 중 오류가 발생했습니다.');
    }
  }

  // archivedTasks와 동일한 목적을 사내고객/사외고객/수시업무에도 적용
  // (2026-08-06). 세 컬렉션 모두 같은 저장 방식(compactForStorage 적용)이라
  // 함수 하나로 묶어서 만든다.
  function makeArchivedCollectionIO(storageKey, getter, setter) {
    return {
      async load() {
        try {
          const val = await decryptString(await safeStorage.get(storageKey));
          setter(val ? JSON.parse(val) : []);
        } catch (e) {
          setter([]);
        }
      },
      async save() {
        try {
          const success = await safeStorage.set(storageKey, await encryptString(JSON.stringify(getter().map(compactForStorage))));
          if (!success) showToast('보관함 저장에 실패했습니다. 다시 시도해주세요.');
        } catch (e) {
          console.error('saveArchived 실패:', e);
          showToast('보관함 저장 중 오류가 발생했습니다.');
        }
      }
    };
  }
  const archivedRequestsIO = makeArchivedCollectionIO(ARCHIVED_REQUESTS_KEY, () => archivedRequests, (v) => { archivedRequests = v; });
  const archivedClaimsIO = makeArchivedCollectionIO(ARCHIVED_CLAIMS_KEY, () => archivedClaims, (v) => { archivedClaims = v; });
  const archivedAdhocTasksIO = makeArchivedCollectionIO(ARCHIVED_ADHOC_KEY, () => archivedAdhocTasks, (v) => { archivedAdhocTasks = v; });
  function loadArchivedRequests() { return archivedRequestsIO.load(); }
  function saveArchivedRequests() { return archivedRequestsIO.save(); }
  function loadArchivedClaims() { return archivedClaimsIO.load(); }
  function saveArchivedClaims() { return archivedClaimsIO.save(); }
  function loadArchivedAdhocTasks() { return archivedAdhocTasksIO.load(); }
  function saveArchivedAdhocTasks() { return archivedAdhocTasksIO.save(); }

  // 완료 처리된 지 ARCHIVE_AFTER_DAYS일이 지난 항목을 활성 배열에서 보관
  // 배열로 실제로 옮긴다(화면에서 숨기기만 하는 게 아니라 배열 자체를 분리 -
  // 그래야 매번 저장/렌더링하는 데이터양이 하루 유입량과 무관하게 일정
  // 수준으로 유지된다). 앱 시작 시 한 번만 실행하면 충분하다(아카이브 대상
  // 여부는 날짜 기준이라 세션 중간에 새로 생기지 않음).
  // dateField: 완료 시점을 담는 필드명 - task/adhocTasks는 completedAt,
  // requests/claims는 completedAt이 없어 반영완료 시점을 담는 processedDate를 쓴다.
  function splitOldCompleted(sourceArray, completedStatus, dateField) {
    const stillActive = [];
    const newlyArchived = [];
    sourceArray.forEach(item => {
      const isOldCompleted = item.status === completedStatus && item[dateField] && daysDiff(item[dateField]) < -ARCHIVE_AFTER_DAYS;
      if (isOldCompleted) newlyArchived.push(item);
      else stillActive.push(item);
    });
    return { stillActive, newlyArchived };
  }

  function archiveOldCompletedTasks() {
    let total = 0;

    const taskResult = splitOldCompleted(tasks, '완료', 'completedAt');
    if (taskResult.newlyArchived.length > 0) {
      tasks = taskResult.stillActive;
      archivedTasks = archivedTasks.concat(taskResult.newlyArchived);
      total += taskResult.newlyArchived.length;
    }

    const adhocResult = splitOldCompleted(adhocTasks, '완료', 'completedAt');
    if (adhocResult.newlyArchived.length > 0) {
      adhocTasks = adhocResult.stillActive;
      archivedAdhocTasks = archivedAdhocTasks.concat(adhocResult.newlyArchived);
      total += adhocResult.newlyArchived.length;
    }

    const requestResult = splitOldCompleted(requests, '반영완료', 'processedDate');
    if (requestResult.newlyArchived.length > 0) {
      requests = requestResult.stillActive;
      archivedRequests = archivedRequests.concat(requestResult.newlyArchived);
      total += requestResult.newlyArchived.length;
    }

    const claimResult = splitOldCompleted(claims, '반영완료', 'processedDate');
    if (claimResult.newlyArchived.length > 0) {
      claims = claimResult.stillActive;
      archivedClaims = archivedClaims.concat(claimResult.newlyArchived);
      total += claimResult.newlyArchived.length;
    }

    return total;
  }

  async function loadRequests() {
    try {
      const val = await decryptString(await safeStorage.get(REQUESTS_KEY));
      requests = val ? JSON.parse(val) : [];
      requests.forEach(r => { if (typeof r.link !== 'string') r.link = ''; });
    } catch (e) {
      requests = [];
    }
  }

  async function saveRequests() {
    try {
      const success = await safeStorage.set(REQUESTS_KEY, await encryptString(JSON.stringify(requests)));
      await saveAllDataToLocalFile(); // 의도적으로 평문 유지 - Power Automate 등 외부 자동화 호환
      if (!success) showToast('저장에 실패했습니다. 다시 시도해주세요.');
      if (accessToken) debouncedSync('requests', syncRequestsToServer);
    } catch (e) {
      showToast('저장 중 오류가 발생했습니다.');
    }
  }

  async function loadClaims() {
    try {
      const val = await decryptString(await safeStorage.get(CLAIMS_KEY));
      claims = val ? JSON.parse(val) : [];
      claims.forEach(c => { if (typeof c.link !== 'string') c.link = ''; });
    } catch (e) {
      claims = [];
    }
  }

  async function saveClaims() {
    try {
      const success = await safeStorage.set(CLAIMS_KEY, await encryptString(JSON.stringify(claims)));
      await saveAllDataToLocalFile(); // 의도적으로 평문 유지 - Power Automate 등 외부 자동화 호환
      if (!success) showToast('저장에 실패했습니다. 다시 시도해주세요.');
      if (accessToken) debouncedSync('claims', syncClaimsToServer);
    } catch (e) {
      showToast('저장 중 오류가 발생했습니다.');
    }
  }

  async function loadSchedule() {
    try {
      const val = await decryptString(await safeStorage.get(SCHEDULE_KEY));
      if (val) {
        monthlyTasks = JSON.parse(val);
      } else {
        monthlyTasks = DEFAULT_MONTHLY_TASKS.map(item => ({ ...item, id: uid('m') }));
        await saveSchedule();
      }
    } catch (e) {
      monthlyTasks = DEFAULT_MONTHLY_TASKS.map(item => ({ ...item, id: uid('m') }));
    }
    monthlyTasks.sort((a, b) => a.day - b.day);
    monthlyTasks.forEach(m => { if (typeof m.link !== 'string') m.link = ''; });
  }

  async function saveSchedule() {
    try {
      const success = await safeStorage.set(SCHEDULE_KEY, await encryptString(JSON.stringify(monthlyTasks)));
      await saveAllDataToLocalFile(); // 의도적으로 평문 유지 - Power Automate 등 외부 자동화 호환
      if (!success) showToast('저장에 실패했습니다. 다시 시도해주세요.');
      if (accessToken) debouncedSync('monthly_tasks', syncMonthlyTasksToServer);
    } catch (e) {
      showToast('저장 중 오류가 발생했습니다.');
    }
  }

  async function loadAdhocTasks() {
    try {
      const val = await decryptString(await safeStorage.get(ADHOC_TASKS_KEY));
      adhocTasks = val ? JSON.parse(val) : [];
      adhocTasks.forEach(t => {
        if (!t.priority || !PRIORITIES.includes(t.priority)) t.priority = '보통';
        if (typeof t.link !== 'string') t.link = '';
      });
    } catch (e) {
      adhocTasks = [];
    }
  }

  async function saveAdhocTasks() {
    try {
      const success = await safeStorage.set(ADHOC_TASKS_KEY, await encryptString(JSON.stringify(adhocTasks)));
      await saveAllDataToLocalFile(); // 의도적으로 평문 유지 - Power Automate 등 외부 자동화 호환
      if (!success) showToast('저장에 실패했습니다. 다시 시도해주세요.');
      if (accessToken) debouncedSync('adhoc_tasks', syncAdhocTasksToServer);
    } catch (e) {
      showToast('저장 중 오류가 발생했습니다.');
    }
  }

  // ── 엑셀(CSV)/JSON 백업 저장 폴더 지정 (File System Access API) ─────────
  // FileSystemDirectoryHandle은 문자열이 아니라서 safeStorage(문자열 전용)에는
  // 저장할 수 없고, 구조화 복제(structured clone)를 지원하는 IndexedDB에 직접
  // 저장해야 브라우저를 껐다 켜도(같은 브라우저·PC 한정) 폴더 지정이 유지된다.
  let exportDirHandle = null;

  const EXPORT_DIR_DB = 'billing-board-export-dir-db';
  const EXPORT_DIR_STORE = 'handles';
  const EXPORT_DIR_KEY = 'exportDir';

  function openExportDirDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB 미지원')); return; }
      const req = indexedDB.open(EXPORT_DIR_DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(EXPORT_DIR_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveExportDirHandleToDb(handle) {
    try {
      const db = await openExportDirDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(EXPORT_DIR_STORE, 'readwrite');
        tx.objectStore(EXPORT_DIR_STORE).put(handle, EXPORT_DIR_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.error('저장 폴더 정보 저장 실패:', e);
    }
  }

  async function loadExportDirHandleFromDb() {
    try {
      const db = await openExportDirDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(EXPORT_DIR_STORE, 'readonly');
        const req = tx.objectStore(EXPORT_DIR_STORE).get(EXPORT_DIR_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      return null;
    }
  }

  async function clearExportDirHandleFromDb() {
    try {
      const db = await openExportDirDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(EXPORT_DIR_STORE, 'readwrite');
        tx.objectStore(EXPORT_DIR_STORE).delete(EXPORT_DIR_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {}
  }

  // 앱 시작 시 이전에 지정해둔 폴더 핸들을 불러온다. 실제 쓰기 권한 확인/재요청은
  // 저장 시점(writeFileToExportDir)에 수행한다(브라우저는 사용자 동작 없이 페이지
  // 로드만으로 권한 프롬프트를 띄우는 것을 허용하지 않는 경우가 많기 때문).
  async function loadExportDirHandle() {
    try {
      exportDirHandle = await loadExportDirHandleFromDb();
    } catch (e) {
      exportDirHandle = null;
    }
  }

  async function pickExportDirectory() {
    if (!window.showDirectoryPicker) {
      alert('현재 브라우저는 폴더 지정 저장(File System Access API)을 지원하지 않습니다. Edge 또는 Chrome 최신 버전을 사용해주세요.');
      return false;
    }
    try {
      const handle = await window.showDirectoryPicker();
      const perm = await handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        showToast('폴더 쓰기 권한이 허용되지 않았습니다.');
        return false;
      }
      exportDirHandle = handle;
      await saveExportDirHandleToDb(handle);
      showToast(`저장 폴더가 '${handle.name}' (으)로 지정되었습니다. 다음 변경 전까지 이 폴더에 저장됩니다.`);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function clearExportDirectory() {
    exportDirHandle = null;
    await clearExportDirHandleFromDb();
    showToast('저장 폴더 지정이 해제되었습니다. 이제부터는 다운로드 방식으로 저장됩니다.');
  }

  // 지정된 폴더에 권한이 있는지 확인(필요 시 재요청)하고, 그 안에 파일을 저장한다.
  // 폴더가 지정되어 있지 않거나 저장에 실패하면 false를 반환해서, 호출부가
  // 기존의 브라우저 다운로드 방식으로 자연스럽게 폴백하도록 한다.
  async function writeFileToExportDir(filename, content, mimeType) {
    if (!exportDirHandle) return false;
    try {
      let perm = await exportDirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        perm = await exportDirHandle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') return false;
      const targetFileHandle = await exportDirHandle.getFileHandle(filename, { create: true });
      const writable = await targetFileHandle.createWritable();
      await writable.write(new Blob([content], { type: mimeType }));
      await writable.close();
      return true;
    } catch (e) {
      console.error('지정 폴더에 파일 저장 실패:', e);
      return false;
    }
  }

  // ── 관련 링크 첨부파일 재연결용 핸들 저장 (File System Access API) ─────
  // 관련 링크에 첨부한 파일을"핸들"로 저장해두면, 나중에 그 업무/요청 카드를
  // 다시 열었을 때도 파일을 재첨부하지 않고 더블클릭만으로 다시 열어볼 수
  // 있다. exportDirHandle과 마찬가지로 구조화 복제가 필요해 IndexedDB에 직접
  // 저장한다. 단, 이 핸들도 실제 폴더 경로 문자열은 절대 주지 않는다(브라우저
  // 보안 정책은 동일하게 적용됨) - "재연결"만 가능할 뿐 "경로 표시"는 여전히
  // 불가능하다.
  const FILE_HANDLE_DB = 'billing-board-attach-handles-db';
  const FILE_HANDLE_STORE = 'handles';

  function openFileHandleDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB 미지원')); return; }
      const req = indexedDB.open(FILE_HANDLE_DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(FILE_HANDLE_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveAttachFileHandle(key, handle) {
    try {
      const db = await openFileHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_HANDLE_STORE, 'readwrite');
        tx.objectStore(FILE_HANDLE_STORE).put(handle, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.error('첨부파일 연결 정보 저장 실패:', e);
    }
  }

  async function loadAttachFileHandle(key) {
    if (!key) return null;
    try {
      const db = await openFileHandleDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_HANDLE_STORE, 'readonly');
        const req = tx.objectStore(FILE_HANDLE_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      return null;
    }
  }

  async function deleteAttachFileHandle(key) {
    if (!key) return;
    try {
      const db = await openFileHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_HANDLE_STORE, 'readwrite');
        tx.objectStore(FILE_HANDLE_STORE).delete(key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {}
  }

  // 첨부마다 고유한 저장 키. 업무 카드가 저장되기 전(신규 등록 중)에도 미리
  // 발급해서 IndexedDB에 저장해두고, 저장 시점에 카드 데이터의 fileHandleKey
  // 필드에 이 값을 함께 기록한다.
  function generateAttachHandleKey() {
    return `fh_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  async function loadCompletionLog() {
    try {
      const val = await decryptString(await safeStorage.get(COMPLETION_LOG_KEY));
      completionLog = val ? JSON.parse(val) : [];
    } catch (e) {
      completionLog = [];
    }
  }

  async function saveCompletionLog() {
    try {
      await safeStorage.set(COMPLETION_LOG_KEY, await encryptString(JSON.stringify(completionLog)));
      if (accessToken) debouncedSync('completion_log', syncCompletionLogToServer);
    } catch (e) {}
  }

  // logCompletion()의 type 필드 폴백 전용(2026-08-09 버그 수정) - requests/claims
  // 객체엔 type/category 필드 자체가 없어서 쓴다. board에 연결된 카드로
  // 만들어졌으면 어차피 그 카드의 type(사내고객/사외고객/정기업무)이 이미
  // 있으니 이 폴백까지 갈 일이 없다 - 연결 안 된 채로 완료된 경우에만 쓰인다.
  const SOURCE_TYPE_LABELS = { request: '사내고객', claim: '사외고객', adhoc: '수시업무', schedule: '정기업무' };

  function logCompletion(task) {
    if (!task) return;
    // 완료 -> 되돌림 -> 재완료를 반복하면 같은 항목이 매번 새 로그로 쌓여
    // "완료 실적" 집계에서 중복 카운트되므로, 같은 taskId의 기존 기록은
    // 지우고 최신 완료 시점 하나로 갱신한다(taskId는 uid() 접두어로 항목
    // 종류마다 달라 다른 종류끼리 충돌하지 않는다).
    completionLog = completionLog.filter(l => l.taskId !== task.id);
    completionLog.push({
      id: uid('log'),
      taskId: task.id,
      title: task.title,
      // 2026-08-09 버그 수정: requests/claims는 type도 category도 없는 객체라서
      // (실제 필드는 salesRep/customer/content뿐 - 21/22-modal-*.js 참고) 예전
      // 코드가 항상 ''로 기록해 완료 실적 통계·PPT 보고서에서 전부 "기타"로
      // 잡히던 버그가 있었다. source(board/schedule/request/claim/adhoc)로
      // 유형을 대신 표시 - board/schedule은 실제 type이 있으니 그대로 쓰고,
      // request/claim/adhoc은 고정 라벨로 채운다(정기업무처럼 이 시점엔 이미
      // source가 확정돼 있어 구분 가능).
      type: task.type || SOURCE_TYPE_LABELS[task.source] || '',
      source: task.source || 'board',
      dueDate: task.dueDate || '',
      completedAt: task.completedAt || todayStr()
    });
    saveCompletionLog();
  }

  async function runAutoBackupIfNeeded() {
    try {
      let manifest = [];
      const manifestVal = await safeStorage.get(AUTO_BACKUP_MANIFEST_KEY);
      if (manifestVal) {
        try { manifest = JSON.parse(manifestVal); } catch (e) { manifest = []; }
      }
      const today = todayStr();
      if (manifest.length > 0 && manifest[manifest.length - 1].date === today) return;

      // archivedTasks는 여기 일부러 포함하지 않는다 - 이미 자기 자신의 키로
      // 항상 최신 상태로 저장되어 있고(ARCHIVED_TASKS_KEY), 매일 도는 이
      // 롤링 백업(최대 AUTO_BACKUP_MAX개)에도 매번 통째로 끼워 넣으면 쌓인
      // 이력만큼 불필요한 중복 저장이 반복된다. 백업 대상은 활성 데이터로
      // 한정해 저장 용량을 낮게 유지한다.
      const snapshot = {
        headerTitles, tasks, requests, claims, monthlyTasks, adhocTasks, types, completionLog,
        backedUpAt: new Date().toISOString()
      };
      // 잠금이 켜져 있으면 이 스냅샷도 반드시 암호화해야 한다 - 안 그러면
      // 잠금 화면을 우회해서 이 IndexedDB 키 하나만 읽어도 전체 데이터가
      // 평문으로 그대로 노출되는, 암호화 자체를 무력화하는 구멍이 된다.
      const key = AUTO_BACKUP_PREFIX + today;
      await safeStorage.set(key, await encryptString(JSON.stringify(snapshot)));
      manifest.push({ key, date: today });

      while (manifest.length > AUTO_BACKUP_MAX) {
        const old = manifest.shift();
        await safeStorage.delete(old.key);
      }
      await safeStorage.set(AUTO_BACKUP_MANIFEST_KEY, JSON.stringify(manifest));

      // Design Ref: §2.2, §6.1 — Plan FR-01/FR-02. 브라우저 저장소 저장은 위에서
      // 이미 끝났으니, 폴더가 지정돼 있으면 같은 스냅샷을 폴더에도 추가로 남긴다.
      // writeFileToExportDir 내부에서 이미 실패를 흡수해 false만 반환하므로,
      // 여기서도 반환값을 무시하고 자동 백업 자체는 항상 성공한 것으로 취급한다
      // (폴더 저장은 "덤"이지 자동 백업의 성공 조건이 아님).
      // 이건 사용자가 매번 의식적으로 누르는 "JSON 백업" 버튼과 달리 매일
      // 조용히 자동으로 실행되는 쓰기라, 잠금이 켜져 있다면 이 사본도 암호화
      // 대상이어야 IndexedDB 스냅샷과 보호 수준이 어긋나지 않는다. (수동
      // "JSON 백업"/"CSV 내보내기" 버튼은 사용자가 그 순간 의도적으로 만드는
      // 이동 가능한 평문 백업이라 그대로 유지 - 서로 다른 용도다.)
      if (exportDirHandle) {
        await writeFileToExportDir(
          `WorkBoard_Backup_${today}.json`,
          encryptionEnabled ? await encryptString(JSON.stringify(snapshot)) : JSON.stringify(snapshot, null, 2),
          'application/json'
        );
      }
    } catch (e) {}
  }

  async function getAutoBackupManifest() {
    try {
      const val = await safeStorage.get(AUTO_BACKUP_MANIFEST_KEY);
      return val ? JSON.parse(val) : [];
    } catch (e) {
      return [];
    }
  }

  // 저장이 실제로 실패하기 전에 미리 여유 용량을 확인해 콘솔/토스트로 경고한다.
  // navigator.storage.estimate()는 Chrome/Edge 등 대부분의 최신 브라우저가
  // 지원하며(IndexedDB 기준 용량이라 이 앱의 실제 저장소와 일치), 미지원
  // 브라우저에서는 조용히 건너뛴다. 앱 시작 시 1회만 확인하면 충분하다(사용
  // 도중 용량이 급격히 바뀌는 경우는 드묾 - 진짜 실패 시점의 안내는 위
  // notifyQuotaExceeded()가 담당).
  async function checkStorageQuota() {
    try {
      if (!navigator.storage || typeof navigator.storage.estimate !== 'function') return;
      const { usage, quota } = await navigator.storage.estimate();
      if (!quota) return;
      const ratio = usage / quota;
      if (ratio >= 0.8) {
        console.warn(`저장 공간 사용률 ${(ratio * 100).toFixed(1)}% (${Math.round(usage / 1024 / 1024)}MB / ${Math.round(quota / 1024 / 1024)}MB) - 여유 공간이 얼마 남지 않았습니다.`);
        notifyQuotaExceeded();
      }
    } catch (e) {
      // estimate() 자체가 실패해도 앱 동작에는 영향 없음(정보성 체크일 뿐)
    }
  }

