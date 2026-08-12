/* ======================================================================
 * 34-modal-gcal-sync.js
 * "관리 도구 > 환경설정 > 캘린더 연동" 모달
 *  - [자동 연동] Google Calendar OAuth(Google Identity Services 토큰 클라이언트)
 *  - [수동 연동] ICS 파일 내보내기(기존 08-calendar.js 재사용)/불러오기(신규)
 *
 * ⚠️ 설계상 한계 - 이 모달 안에서도 사용자에게 그대로 안내함:
 *  1) 이 앱은 서버가 없는 순수 정적 파일이다. Google이 발급하는 정식
 *     Refresh Token(장기 재인증용)은 client_secret이 있어야 쓸 수 있는데,
 *     그 값을 정적 JS에 넣으면 누구나 브라우저 소스보기로 훔쳐 다른 사람의
 *     구글 계정에 접근할 수 있다 - 그래서 Google 스스로도 브라우저(공개)
 *     클라이언트에는 Refresh Token을 발급하지 않는다. 대신 Google Identity
 *     Services의 "조용한 재인증"(prompt:'none')으로 짧은 수명(~1시간)
 *     access token을 탭이 열려있는 동안 주기적으로 다시 받아오는 방식을
 *     쓴다 - 구글 로그아웃/서드파티 쿠키 차단 등 환경에 따라 실패할 수 있어
 *     100% 무소음을 보장하진 않는다(그때는 재연결이 필요할 수 있음).
 *  2) "자동 동기화"도 진짜 실시간(푸시)이 아니라 GOOGLE_CALENDAR_POLL_INTERVAL_MS
 *     주기로 확인하는 폴링이다. 진짜 푸시 동기화는 공개 HTTPS 웹훅 서버가
 *     있어야 가능한데 이 앱엔 서버가 없다.
 *  3) 사용법: 사용자가 먼저 Google Cloud Console에서 OAuth 클라이언트
 *     ID(웹 애플리케이션)를 직접 만들고, 이 앱이 실제로 열리는 고정 URL을
 *     "승인된 자바스크립트 원본"에 등록해야 한다. file://로 열거나 매번
 *     다른 주소에서 열리는 환경에서는 Google 로그인 자체가 동작하지 않는다.
 *  4) 로컬에서 업무 카드를 완전히 삭제해도 이미 만들어진 구글 이벤트는
 *     자동으로 지워지지 않는다(dueDate를 비운 경우만 정리함). 알려진 한계.
 * ====================================================================== */

  // ────────────────────────────────────────────────────────────────────
  // ICS 불러오기 (수동 연동) - 서버/OAuth 없이 동작
  // ────────────────────────────────────────────────────────────────────

  const ICS_IMPORT_CHUNK_SIZE = 25; // 대용량 파일에서도 메인 스레드를 오래 막지 않기 위한 청크 크기
  const ICS_TASKBOARD_UID_RE = /^taskboard-(.+)@sejong-billing-board$/;

  // icsEscape(08-calendar.js)의 역함수 - ICS 예약문자 이스케이프 해제
  function icsUnescape(str) {
    return (str || '')
      .replace(/\\n/g, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  }

  // ICS 줄 접기(75자 넘으면 다음 줄 맨 앞에 공백/탭을 붙여 이어붙이는 규칙) 해제
  function unfoldIcsLines(text) {
    return (text || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  }

  // "20260804T093000Z" / "20260804T093000"(floating) / "20260804"(날짜만) 세
  // 형태를 KST(UTC+9, 서머타임 없음) 기준 {date, time}로 변환. 이 앱의 캘린더
  // 기능은 애초에 전부 Asia/Seoul 하나만 가정하므로(구글 임베드 ctz=Asia%2FSeoul
  // 등), TZID가 명시된 다른 시간대까지 범용으로 처리하진 않고 UTC(Z 접미사)와
  // "이미 KST인 floating time" 두 가지만 정확히 처리한다.
  function parseIcsDateTime(value) {
    if (!value) return null;
    const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
    if (!m) return null;
    const [, y, mo, d, h, mi, s, z] = m;
    if (h === undefined) return { date: `${y}-${mo}-${d}`, time: '' };
    const pad = (n) => String(n).padStart(2, '0');
    if (z) {
      const utcMs = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0));
      const kst = new Date(utcMs + 9 * 60 * 60 * 1000);
      return {
        date: `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())}`,
        time: `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}`
      };
    }
    return { date: `${y}-${mo}-${d}`, time: `${h}:${mi}` };
  }

  // VCALENDAR 텍스트를 VEVENT 단위로 쪼개 {uid, summary, description, date, time} 배열로 파싱
  function parseIcsEvents(icsText) {
    const unfolded = unfoldIcsLines(icsText);
    const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
    const events = [];
    blocks.forEach(block => {
      const body = block.split('END:VEVENT')[0];
      const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
      const fields = {};
      lines.forEach(line => {
        const idx = line.indexOf(':');
        if (idx < 0) return;
        let key = line.slice(0, idx).split(';')[0].toUpperCase(); // "DTSTART;VALUE=DATE" -> "DTSTART"
        const value = line.slice(idx + 1);
        if (!fields[key]) fields[key] = value;
      });
      if (!fields.DTSTART) return;
      const dt = parseIcsDateTime(fields.DTSTART);
      if (!dt) return;
      events.push({
        uid: fields.UID || '',
        summary: icsUnescape(fields.SUMMARY || ''),
        description: icsUnescape(fields.DESCRIPTION || ''),
        date: dt.date,
        time: dt.time
      });
    });
    return events;
  }

  // 이미 파싱된 이벤트 배열을 청크 단위로 나눠 setTimeout(0)으로 양보해가며
  // 업무카드로 반영한다(수백~수천 건이어도 그 순간 화면이 멈춘 것처럼 보이지
  // 않도록). UID 기반 매핑으로 중복 가져오기를 막는다:
  //  - taskboard-<id>@sejong-billing-board (이 앱이 예전에 내보낸 파일을 재가져오기)
  //    -> 새 카드를 만들지 않고 원래 업무카드를 최신 내용으로 갱신
  //  - 그 외 UID가 이미 어떤 업무의 icsUid와 같음 -> 이미 가져온 적 있음, 건너뜀
  //  - 그 외 -> 새 업무카드 생성(Work Board '대기' 상태)
  function processIcsEventsInChunks(events, onProgress) {
    return new Promise((resolve) => {
      let i = 0;
      let created = 0, updated = 0, skipped = 0;
      function step() {
        const end = Math.min(i + ICS_IMPORT_CHUNK_SIZE, events.length);
        for (; i < end; i++) {
          const ev = events[i];
          const uidMatch = ev.uid && ev.uid.match(ICS_TASKBOARD_UID_RE);
          if (uidMatch) {
            const task = tasks.find(t => t.id === uidMatch[1]);
            if (task) {
              task.dueDate = ev.date;
              task.dueTime = ev.time;
              updated++;
            } else {
              skipped++; // 원본 카드가 이미 삭제된 경우
            }
            continue;
          }
          if (ev.uid && tasks.some(t => t.icsUid === ev.uid)) {
            skipped++; // 같은 UID로 이미 가져온 적 있음(중복 방지)
            continue;
          }
          tasks.push({
            id: uid(),
            title: ev.summary || '(제목 없음)',
            type: types.includes('기타') ? '기타' : (types[0] || '기타'),
            priority: '보통',
            receiptDate: todayStr(),
            processedDate: '',
            dueDate: ev.date,
            dueTime: ev.time,
            status: '대기',
            link: '',
            notes: ev.description,
            icsUid: ev.uid || undefined
          });
          created++;
        }
        if (onProgress) onProgress(i, events.length);
        if (i < events.length) setTimeout(step, 0);
        else resolve({ created, updated, skipped });
      }
      step();
    });
  }

  async function handleIcsFileImport(overlay, file) {
    const progressEl = overlay.querySelector('#ics-import-progress');
    if (progressEl) {
      progressEl.classList.remove('hidden');
      progressEl.textContent = `${file.name} 읽는 중...`;
    }
    try {
      // UTF-8 인코딩 강제 - readAsText의 두 번째 인자를 명시하지 않으면 일부
      // 환경에서 시스템 기본 인코딩으로 잘못 추측해 한글이 깨질 수 있다.
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error || new Error('파일을 읽지 못했습니다.'));
        reader.readAsText(file, 'UTF-8');
      });
      const events = parseIcsEvents(text);
      if (events.length === 0) {
        if (progressEl) progressEl.textContent = 'VEVENT를 찾지 못했습니다. 올바른 .ics 파일인지 확인해주세요.';
        return;
      }
      const result = await processIcsEventsInChunks(events, (done, total) => {
        if (progressEl) progressEl.textContent = `가져오는 중... (${done}/${total})`;
      });
      const saved = await saveTasks();
      render();
      if (!saved) {
        if (progressEl) progressEl.textContent = '⚠️ 가져온 내용을 저장하지 못했습니다. 저장 공간을 확인해주세요.';
        showToast('ICS 파일은 읽었지만 저장에 실패했습니다.');
        return;
      }
      if (progressEl) {
        progressEl.textContent = `완료: 새 업무 ${result.created}건 추가, ${result.updated}건 갱신, ${result.skipped}건 건너뜀(중복/원본삭제).`;
      }
      showToast(`ICS 가져오기 완료 (새 업무 ${result.created}건 추가)`);
    } catch (err) {
      console.error('ICS 가져오기 실패:', err);
      if (progressEl) progressEl.textContent = '⚠️ ICS 파일을 읽는 중 오류가 발생했습니다.';
      showToast('ICS 파일을 읽는 중 오류가 발생했습니다.');
    }
  }

  // ────────────────────────────────────────────────────────────────────
  // Google Calendar OAuth (자동 연동)
  // ────────────────────────────────────────────────────────────────────

  const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';

  async function googleApiFetch(path, options) {
    if (!googleAccessToken) throw new Error('Google 계정에 연결되어 있지 않습니다.');
    const res = await fetch(`${GOOGLE_CALENDAR_API_BASE}${path}`, Object.assign({}, options, {
      headers: Object.assign({
        'Authorization': `Bearer ${googleAccessToken}`,
        'Content-Type': 'application/json'
      }, options && options.headers)
    }));
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Google Calendar API 오류 (${res.status}): ${body.slice(0, 200)}`);
    }
    if (res.status === 204) return null;
    return res.json();
  }

  function buildGoogleEventBody(task) {
    const nowIso = new Date().toISOString();
    const body = {
      summary: `[${task.status}] ${task.title}`,
      description: task.notes || '',
      extendedProperties: { private: { workboardTaskId: task.id, workboardPushedAt: nowIso } }
    };
    if (task.dueTime) {
      const startIso = new Date(`${task.dueDate}T${task.dueTime}:00+09:00`).toISOString();
      const endIso = new Date(new Date(startIso).getTime() + 60 * 60 * 1000).toISOString();
      body.start = { dateTime: startIso };
      body.end = { dateTime: endIso };
    } else {
      const endDate = new Date(`${task.dueDate}T00:00:00+09:00`);
      endDate.setDate(endDate.getDate() + 1);
      body.start = { date: task.dueDate };
      body.end = { date: endDate.toISOString().slice(0, 10) };
    }
    return body;
  }

  function googleCalendarInsertEvent(task) {
    return googleApiFetch('/calendars/primary/events', { method: 'POST', body: JSON.stringify(buildGoogleEventBody(task)) });
  }
  function googleCalendarPatchEvent(task) {
    return googleApiFetch(`/calendars/primary/events/${encodeURIComponent(task.googleEventId)}`, { method: 'PATCH', body: JSON.stringify(buildGoogleEventBody(task)) });
  }
  async function googleCalendarDeleteEvent(eventId) {
    try {
      await googleApiFetch(`/calendars/primary/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
    } catch (e) {
      // 이미 구글 쪽에서 삭제된 이벤트(404)일 수 있음 - 조용히 무시
    }
  }
  async function googleCalendarListUpdatedEvents(updatedMinIso) {
    const params = new URLSearchParams({ singleEvents: 'true', showDeleted: 'true', maxResults: '250' });
    if (updatedMinIso) params.set('updatedMin', updatedMinIso);
    const data = await googleApiFetch(`/calendars/primary/events?${params.toString()}`);
    return (data && data.items) || [];
  }

  // ── OAuth 토큰(access token만 - Refresh Token 없음, 파일 상단 주석 참고) ──
  function ensureGoogleTokenClient() {
    if (!window.google || !google.accounts || !google.accounts.oauth2) return null;
    if (!googleTokenClient) {
      googleTokenClient = google.accounts.oauth2.initTokenClient({
        client_id: googleOAuthClientId,
        scope: GOOGLE_CALENDAR_SCOPE,
        callback: () => {} // 요청마다 아래에서 콜백을 덮어써서 요청별로 분기 처리
      });
    }
    return googleTokenClient;
  }

  function requestGoogleAccessToken(interactive) {
    return new Promise((resolve, reject) => {
      const client = ensureGoogleTokenClient();
      if (!client) { reject(new Error('Google 로그인 스크립트를 아직 불러오지 못했습니다.')); return; }
      client.callback = (resp) => {
        if (resp && resp.access_token) {
          googleAccessToken = resp.access_token;
          resolve(resp.access_token);
        } else {
          reject(new Error((resp && resp.error) || '토큰을 받지 못했습니다.'));
        }
      };
      client.error_callback = (err) => reject(new Error((err && err.type) || 'Google 인증이 취소되었습니다.'));
      client.requestAccessToken({ prompt: interactive ? 'consent' : 'none' });
    });
  }

  async function connectGoogleCalendarAccount() {
    if (!googleOAuthClientId) { showToast('먼저 OAuth 클라이언트 ID를 저장해주세요.'); return; }
    try {
      await requestGoogleAccessToken(true);
      const primary = await googleApiFetch('/calendars/primary');
      googleCalendarAccountEmail = primary.id || '';
      await saveGoogleCalendarAccount();
      startGoogleTokenSilentRefresh();
      if (googleCalendarSyncEnabled) startGoogleSyncPolling();
      showToast(`Google 계정(${googleCalendarAccountEmail})에 연결되었습니다.`);
    } catch (err) {
      console.error('Google 계정 연결 실패:', err);
      showToast('Google 계정 연결에 실패했습니다. 권한 요청을 취소했거나 팝업이 차단됐을 수 있습니다.');
    }
    renderGcalSyncModalIfOpen();
  }

  async function disconnectGoogleCalendarAccount(opts) {
    const silent = opts && opts.silent;
    stopGoogleSyncPolling();
    stopGoogleTokenSilentRefresh();
    if (googleAccessToken && window.google && google.accounts && google.accounts.oauth2) {
      try { google.accounts.oauth2.revoke(googleAccessToken, () => {}); } catch (e) {}
    }
    googleAccessToken = '';
    googleCalendarAccountEmail = '';
    googleTokenClient = null;
    await saveGoogleCalendarAccount();
    if (!silent) showToast('Google 캘린더 연동이 해제되었습니다.');
    renderGcalSyncModalIfOpen();
  }

  async function changeGoogleCalendarAccount() {
    if (!confirm('계정을 변경하시겠습니까?\n다른 구글 계정으로 다시 로그인하며, 이전 계정과의 연동 매핑은 초기화되어 모든 업무가 새 계정에 새로 등록됩니다.')) return;
    await disconnectGoogleCalendarAccount({ silent: true });
    // 계정 전환 시 기존 매핑 데이터 초기화 - 예전 계정의 이벤트 ID는 새 계정에서 의미가 없다.
    tasks.forEach(t => { delete t.googleEventId; delete t.googlePushedSignature; delete t.googlePushedAt; });
    await saveTasks();
    googleSyncLastPolledAt = '';
    await connectGoogleCalendarAccount();
  }

  function startGoogleTokenSilentRefresh() {
    stopGoogleTokenSilentRefresh();
    googleTokenRefreshTimer = setInterval(async () => {
      try {
        await requestGoogleAccessToken(false);
      } catch (err) {
        // 조용히 재시도할 뿐 팝업을 강제로 띄우지 않는다(파일 상단 주석 1번 참고).
        console.warn('Google 토큰 조용한 재인증 실패:', err);
      }
    }, GOOGLE_TOKEN_SILENT_REFRESH_MS);
  }
  function stopGoogleTokenSilentRefresh() {
    if (googleTokenRefreshTimer) { clearInterval(googleTokenRefreshTimer); googleTokenRefreshTimer = null; }
  }

  // ── 동기화 사이클(폴링) - 매 주기마다 "로컬 -> 구글 푸시" 후 "구글 -> 로컬 풀" 순서로 실행 ──
  function computeGooglePushSignature(task) {
    return `${task.status}|${task.title}|${task.dueDate}|${task.dueTime || ''}`;
  }

  // 낙관적 업데이트 + 롤백: 성공한 항목만 googleEventId/시그니처를 갱신해서
  // "동기화 완료"로 표시하고, 실패한 항목은 그대로 두어(롤백) 다음 주기에
  // 다시 시도되게 한다. 성공은 조용히 넘어가고 실패만 콘솔/토스트로 알린다.
  async function pushLocalTaskChangesToGoogle() {
    if (encryptionLocked) return; // lock-memory-clear(2026-08-04) - 잠금 중엔 tasks를 건드리지 않는다
    let changed = false;
    let failCount = 0;
    for (const task of tasks) {
      if (!task.dueDate) continue;
      const signature = computeGooglePushSignature(task);
      if (task.googleEventId && task.googlePushedSignature === signature) continue; // 변경 없음
      try {
        if (task.googleEventId) {
          await googleCalendarPatchEvent(task);
        } else {
          const created = await googleCalendarInsertEvent(task);
          task.googleEventId = created.id;
        }
        task.googlePushedSignature = signature;
        task.googlePushedAt = new Date().toISOString();
        changed = true;
      } catch (err) {
        failCount++;
        console.error('업무 -> 구글 캘린더 푸시 실패:', task.id, err);
      }
    }
    // dueDate가 비워진 업무인데 예전에 만든 구글 이벤트가 남아있으면 정리(무한 잔존 방지)
    for (const task of tasks) {
      if (!task.dueDate && task.googleEventId) {
        await googleCalendarDeleteEvent(task.googleEventId);
        delete task.googleEventId;
        delete task.googlePushedSignature;
        delete task.googlePushedAt;
        changed = true;
      }
    }
    if (changed) await saveTasks();
    if (failCount > 0) showToast(`구글 캘린더로 ${failCount}건 동기화하지 못했습니다. 다음 주기에 다시 시도합니다.`);
  }

  async function pullGoogleCalendarChanges() {
    if (encryptionLocked) return; // lock-memory-clear(2026-08-04) - 잠금 중엔 tasks를 건드리지 않는다
    const sinceIso = googleSyncLastPolledAt || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const nowIso = new Date().toISOString();
    const events = await googleCalendarListUpdatedEvents(sinceIso);
    let changed = false;
    events.forEach(ev => {
      const taskId = ev.extendedProperties && ev.extendedProperties.private && ev.extendedProperties.private.workboardTaskId;
      if (!taskId) return; // 이 앱과 무관하게 직접 구글캘린더에 등록한 일정은 건드리지 않음
      const task = tasks.find(t => t.id === taskId);
      if (!task) return; // 로컬에서 이미 삭제된 업무 - 자동 재생성하지 않음(안전한 방향)

      if (ev.status === 'cancelled') {
        delete task.googleEventId;
        delete task.googlePushedSignature;
        changed = true;
        return;
      }

      // 자기 자신이 방금 푸시한 게 그대로 돌아온 경우(에코)는 건너뛴다 -
      // 무한 동기화 루프 방지의 핵심.
      const pushedAt = task.googlePushedAt ? new Date(task.googlePushedAt).getTime() : 0;
      const updatedAt = ev.updated ? new Date(ev.updated).getTime() : 0;
      if (updatedAt <= pushedAt) return;

      // 여기까지 왔다면 구글 캘린더에서 직접 수정된 진짜 외부 변경
      const summaryMatch = (ev.summary || '').match(/^\[[^\]]*\]\s*(.*)$/);
      const newTitle = summaryMatch ? summaryMatch[1] : (ev.summary || task.title);
      let newDate = task.dueDate, newTime = task.dueTime || '';
      if (ev.start) {
        if (ev.start.dateTime) {
          const d = new Date(ev.start.dateTime);
          newDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          newTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        } else if (ev.start.date) {
          newDate = ev.start.date;
          newTime = '';
        }
      }
      task.title = newTitle;
      task.dueDate = newDate;
      task.dueTime = newTime;
      task.googlePushedSignature = computeGooglePushSignature(task);
      task.googlePushedAt = nowIso;
      changed = true;
    });
    googleSyncLastPolledAt = nowIso;
    if (changed) {
      const saved = await saveTasks();
      render();
      if (saved) showToast('구글 캘린더에서 변경된 일정을 동기화했습니다.');
    }
  }

  async function runGoogleCalendarSyncCycle() {
    if (!googleAccessToken || !googleCalendarAccountEmail) return;
    try {
      await pushLocalTaskChangesToGoogle();
      await pullGoogleCalendarChanges();
    } catch (err) {
      console.error('구글 캘린더 동기화 실패:', err);
      showToast('구글 캘린더 동기화 중 오류가 발생했습니다. 잠시 후 다시 시도합니다.');
    }
  }

  function startGoogleSyncPolling() {
    stopGoogleSyncPolling();
    runGoogleCalendarSyncCycle();
    googleSyncPollTimer = setInterval(runGoogleCalendarSyncCycle, GOOGLE_CALENDAR_POLL_INTERVAL_MS);
  }
  function stopGoogleSyncPolling() {
    if (googleSyncPollTimer) { clearInterval(googleSyncPollTimer); googleSyncPollTimer = null; }
  }

  async function toggleGoogleCalendarSync() {
    googleCalendarSyncEnabled = !googleCalendarSyncEnabled;
    await saveGoogleCalendarSyncEnabled();
    if (googleCalendarSyncEnabled && googleAccessToken) startGoogleSyncPolling();
    else stopGoogleSyncPolling();
    renderGcalSyncModalIfOpen();
  }

  // 새로고침 등으로 앱이 다시 시작됐을 때, 이전에 연동+자동동기화를 켜둔
  // 상태였다면 조용한 재인증을 먼저 시도해 폴링을 이어간다. access token은
  // 메모리 전용이라 새로고침 시 사라지므로 여기서 다시 받아와야 한다
  // (04-storage.js initData()에서 호출됨).
  async function resumeGoogleCalendarSyncIfEnabled() {
    if (!googleCalendarAccountEmail || !googleOAuthClientId) return;
    try {
      await requestGoogleAccessToken(false);
      startGoogleTokenSilentRefresh();
      if (googleCalendarSyncEnabled) startGoogleSyncPolling();
    } catch (err) {
      console.warn('Google 캘린더 자동 재연결 실패(조용히 무시 - 관리 도구에서 재연결 가능):', err);
    }
  }

  // ────────────────────────────────────────────────────────────────────
  // 모달 UI
  // ────────────────────────────────────────────────────────────────────

  let gcalSyncActiveTab = 'auto';
  let gcalSyncForceClientIdEdit = false;

  // Google 자동 연동(OAuth) 탭은 코드는 그대로 두되(차후 설정 예정), 지금은
  // 모달에 노출하지 않는다 - 아직 배포 고정 URL/OAuth 클라이언트 ID가 준비되지
  // 않아 실제로 쓸 수 없는 기능을 사용자에게 보여줘 봐야 혼란만 준다. 나중에
  // 다시 열려면 아래 GCAL_SYNC_SHOW_AUTO_TAB만 true로 바꾸면 된다.
  const GCAL_SYNC_SHOW_AUTO_TAB = false;

  function openGcalSyncModal() {
    removeExistingModal();
    gcalSyncActiveTab = GCAL_SYNC_SHOW_AUTO_TAB ? 'auto' : 'manual';
    gcalSyncForceClientIdEdit = false;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box gcal-sync-modal-box">
        ${modalHeaderHtml('🗓', GCAL_SYNC_SHOW_AUTO_TAB ? '캘린더 연동 설정' : '캘린더 연동 (ICS)')}
        ${GCAL_SYNC_SHOW_AUTO_TAB ? `<div class="gcal-sync-tabs">
          <button type="button" class="gcal-sync-tab-btn" data-tab="auto">자동 연동 (Google)</button>
          <button type="button" class="gcal-sync-tab-btn" data-tab="manual">수동 연동 (ICS)</button>
        </div>` : ''}
        <div id="gcal-sync-panel"></div>
        <div class="modal-actions" style="margin-top:14px;">
          <div></div>
          <button type="button" class="btn-secondary" id="gcal-sync-close">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector('#gcal-sync-close').onclick = () => closeModal(overlay);

    overlay.querySelectorAll('.gcal-sync-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        gcalSyncActiveTab = btn.dataset.tab;
        renderGcalSyncPanel(overlay);
      });
    });

    renderGcalSyncPanel(overlay);
  }

  // 동기화 진행 중 상태 변화(연결 성공/실패, 토글 등)가 모달이 열린 채로 일어날
  // 수 있으므로, 그때마다 이걸 호출해 현재 열려있으면 패널만 다시 그린다.
  function renderGcalSyncModalIfOpen() {
    const overlay = document.getElementById('modal-overlay');
    if (overlay && overlay.querySelector('#gcal-sync-panel')) renderGcalSyncPanel(overlay);
  }

  function renderGcalSyncPanel(overlay) {
    overlay.querySelectorAll('.gcal-sync-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === gcalSyncActiveTab);
    });
    const panel = overlay.querySelector('#gcal-sync-panel');
    panel.innerHTML = gcalSyncActiveTab === 'auto' ? renderGcalAutoTabHtml() : renderGcalManualTabHtml();
    attachGcalSyncPanelEvents(overlay);
  }

  function renderGcalAutoTabHtml() {
    const pollMinutes = Math.round(GOOGLE_CALENDAR_POLL_INTERVAL_MS / 60000);

    if (!googleOAuthClientId || gcalSyncForceClientIdEdit) {
      return `
        <p class="gcal-sync-desc">실시간 양방향 자동 동기화 - 정확히는 ${pollMinutes}분마다 확인하는 폴링 방식입니다(진짜 실시간 푸시는 서버가 필요해 이 앱 구조상 불가능합니다).</p>
        <div class="gcal-sync-setup-notice">
          <p class="gcal-sync-setup-title">⚠️ 사전 준비가 필요합니다 (한 번만 설정)</p>
          <ol>
            <li>Google Cloud Console에서 프로젝트를 만들고 "OAuth 동의 화면"을 구성하세요.</li>
            <li>사용자 인증 정보 → OAuth 클라이언트 ID → <strong>웹 애플리케이션</strong>을 선택하세요.</li>
            <li>"승인된 자바스크립트 원본"에 이 앱이 실제로 열리는 고정 주소를 등록하세요. (파일을 더블클릭해서 여는 방식이나 매번 바뀌는 주소에서는 동작하지 않습니다)</li>
            <li>발급된 클라이언트 ID를 아래에 붙여넣고 저장하세요.</li>
          </ol>
          <input type="text" id="gcal-oauth-clientid-input" placeholder="xxxxxxxx.apps.googleusercontent.com" value="${escapeHtml(gcalSyncForceClientIdEdit ? googleOAuthClientId : '')}">
          <button type="button" class="btn-primary btn-sm" id="gcal-oauth-clientid-save">저장</button>
        </div>
      `;
    }

    if (!googleCalendarAccountEmail) {
      return `
        <p class="gcal-sync-desc">Google 계정을 연결하면 Work Board 업무 마감일과 구글 캘린더가 서로 동기화됩니다. (${pollMinutes}분마다 확인하는 방식이며 완전한 실시간은 아닙니다)</p>
        <button type="button" class="btn-primary" id="gcal-connect-btn">Google 계정 연결</button>
        <button type="button" class="btn-secondary btn-sm" id="gcal-oauth-clientid-change" style="margin-left:8px;">클라이언트 ID 변경</button>
      `;
    }

    return `
      <div class="gcal-account-row">
        <span class="gcal-connected-badge">✅ 연동됨</span>
        <strong>${escapeHtml(googleCalendarAccountEmail)}</strong>
      </div>
      <div class="tool-row-toggle gcal-sync-toggle-row">
        <span class="tool-row-text"><span class="tool-row-label">자동 동기화</span><span class="tool-row-desc">${pollMinutes}분마다 변경 사항 확인·반영(탭이 열려 있는 동안만 동작)</span></span>
        <button type="button" class="toggle-switch ${googleCalendarSyncEnabled ? 'on' : ''}" id="gcal-sync-toggle" role="switch" aria-checked="${googleCalendarSyncEnabled}">
          <span class="toggle-switch-knob"></span>
        </button>
      </div>
      <div class="gcal-account-actions">
        <button type="button" class="btn-secondary btn-sm" id="gcal-account-change-btn">계정 변경</button>
        <button type="button" class="btn-secondary btn-sm gcal-disconnect-btn" id="gcal-disconnect-btn">연동 해제</button>
      </div>
    `;
  }

  function renderGcalManualTabHtml() {
    return `
      <p class="gcal-sync-desc">일회성 파일 내보내기/불러오기입니다. 서버·로그인 없이 안전하게 동작합니다.</p>
      <div class="gcal-manual-actions">
        <button type="button" class="btn-secondary" id="ics-export-btn-modal">📤 ICS 파일 내보내기</button>
        <button type="button" class="btn-secondary" id="ics-import-btn">📥 ICS 파일 불러오기</button>
        <input type="file" id="ics-import-input" accept=".ics" class="hidden">
      </div>
      <div id="ics-import-progress" class="ics-import-progress hidden"></div>
    `;
  }

  function attachGcalSyncPanelEvents(overlay) {
    const clientIdSaveBtn = overlay.querySelector('#gcal-oauth-clientid-save');
    if (clientIdSaveBtn) {
      clientIdSaveBtn.addEventListener('click', async () => {
        const input = overlay.querySelector('#gcal-oauth-clientid-input');
        const value = input ? input.value.trim() : '';
        if (!value) { showToast('클라이언트 ID를 입력해주세요.'); return; }
        googleOAuthClientId = value;
        googleTokenClient = null; // 클라이언트 ID가 바뀌었으니 다음 요청 시 새로 생성되게 함
        gcalSyncForceClientIdEdit = false;
        await saveGoogleOAuthClientId();
        showToast('클라이언트 ID가 저장되었습니다.');
        renderGcalSyncPanel(overlay);
      });
    }

    const clientIdChangeBtn = overlay.querySelector('#gcal-oauth-clientid-change');
    if (clientIdChangeBtn) {
      clientIdChangeBtn.addEventListener('click', () => {
        gcalSyncForceClientIdEdit = true;
        renderGcalSyncPanel(overlay);
      });
    }

    const connectBtn = overlay.querySelector('#gcal-connect-btn');
    if (connectBtn) {
      connectBtn.addEventListener('click', async () => {
        connectBtn.disabled = true;
        connectBtn.textContent = '연결 중...';
        await connectGoogleCalendarAccount();
      });
    }

    const syncToggle = overlay.querySelector('#gcal-sync-toggle');
    if (syncToggle) syncToggle.addEventListener('click', toggleGoogleCalendarSync);

    const changeBtn = overlay.querySelector('#gcal-account-change-btn');
    if (changeBtn) changeBtn.addEventListener('click', changeGoogleCalendarAccount);

    const disconnectBtn = overlay.querySelector('#gcal-disconnect-btn');
    if (disconnectBtn) {
      disconnectBtn.addEventListener('click', async () => {
        if (!confirm('Google 캘린더 연동을 해제하시겠습니까?')) return;
        await disconnectGoogleCalendarAccount();
      });
    }

    const icsExportBtn = overlay.querySelector('#ics-export-btn-modal');
    if (icsExportBtn) icsExportBtn.addEventListener('click', exportCalendarToIcs);

    const icsImportBtn = overlay.querySelector('#ics-import-btn');
    const icsImportInput = overlay.querySelector('#ics-import-input');
    if (icsImportBtn && icsImportInput) {
      icsImportBtn.addEventListener('click', () => icsImportInput.click());
      icsImportInput.addEventListener('change', async () => {
        const file = icsImportInput.files && icsImportInput.files[0];
        icsImportInput.value = '';
        if (!file) return;
        await handleIcsFileImport(overlay, file);
      });
    }
  }
