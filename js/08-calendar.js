/* ======================================================================
 * 08-calendar.js
 * FullCalendar 연동, 캘린더 탭 콘텐츠, ICS(구글캘린더 등) 내보내기
 * ====================================================================== */

  function taskCalendarCategory(t) {
    if (t.type === '영업요청') return 'request';
    if (t.type === '고객요청') return 'claim';
    if (t.source === 'schedule') return 'schedule';
    // 2026-08-09 버그 수정: 수시업무(source==='adhoc') 카드가 이 분기가 없어
    // 전부 'board'로 잡혀 Work Board 캘린더 필터에 뒤섞여 있었다(독립 필터 불가).
    if (t.source === 'adhoc') return 'adhoc';
    return 'board';
  }

  // ICS(iCalendar) 텍스트의 예약문자(콤마, 세미콜론, 줄바꿈 등) 이스케이프
  function icsEscape(str) {
    return (str || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  // 현재 캘린더 필터에 맞는 업무들을 표준 .ics 캘린더 파일로 생성한다.
  // UID를 업무 id 기반으로 고정해서, 같은 파일을 재가져오기 해도
  // 구글캘린더 쪽에서 "새 일정 추가"가 아니라 "기존 일정 갱신"으로 처리되도록 한다.
  function generateIcsContent() {
    const filtered = tasks.filter(t => t.dueDate && calendarFilters[taskCalendarCategory(t)]);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WorkBoard//WorkBoard//KO', 'CALSCALE:GREGORIAN'];

    filtered.forEach(t => {
      const dt = (t.dueDate || '').replace(/-/g, '');
      if (!dt) return;
      const descParts = [];
      if (t.type) descParts.push(`유형: ${t.type}`);
      if (t.priority) descParts.push(`우선순위: ${t.priority}`);
      if (t.notes) descParts.push(t.notes);

      lines.push('BEGIN:VEVENT');
      lines.push(`UID:taskboard-${t.id}@sejong-billing-board`);
      lines.push(`DTSTAMP:${stamp}`);
      if (t.dueTime) {
        // 시간대로 이동된 일정: KST(UTC+9) 기준 시각을 UTC로 변환해 시간이 있는 일정으로 내보낸다.
        // 종료 시각은 기본 1시간짜리 일정으로 잡는다(구글캘린더는 DTSTART만으로는 시간 일정을 만들 수 없음).
        const startUtc = new Date(`${t.dueDate}T${t.dueTime}:00+09:00`);
        const endUtc = new Date(startUtc.getTime() + 60 * 60 * 1000);
        const fmtUtc = (d) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
        lines.push(`DTSTART:${fmtUtc(startUtc)}`);
        lines.push(`DTEND:${fmtUtc(endUtc)}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${dt}`);
      }
      lines.push(`SUMMARY:${icsEscape(`[${t.status}] ${t.title}`)}`);
      if (descParts.length) lines.push(`DESCRIPTION:${icsEscape(descParts.join('\n'))}`);
      lines.push(`STATUS:${t.status === '완료' ? 'CONFIRMED' : 'NEEDS-ACTION'}`);
      lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  function exportCalendarToIcs() {
    const content = generateIcsContent();
    const blob = new Blob([content], { type: 'text/calendar;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `WorkBoard_Calendar_${todayStr()}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('.ics 파일이 다운로드되었습니다. 구글캘린더 설정 > 가져오기/내보내기 > 가져오기에서 불러오세요.');
  }

  function initCalendar() {
    const calendarEl = document.getElementById('calendar');
    if (!calendarEl || typeof FullCalendar === 'undefined') return;

    if (calendarInstance) {
      calendarInstance.destroy();
      calendarInstance = null;
    }

    const events = tasks
      .filter(t => t.dueDate && calendarFilters[taskCalendarCategory(t)])
      .map(t => {
        const hasTime = !!t.dueTime;
        // D-day 자동 시각화(2026-08-12) - 상태 점(dot) 색은 그대로 "진행 단계"를
        // 나타내고, 여기에 더해 지연/오늘마감/내일마감 이벤트는 왼쪽 강조 바 색(CSS)과
        // 제목 앞 D-day 텍스트로 "얼마나 급한지"까지 한 번에 보이게 한다.
        // dueDdayBadge/dueRowClass는 06-domain-logic.js 참고 - 보드 카드의
        // dday-chip과 동일한 판정 로직을 그대로 재사용한다.
        const ddayInfo = dueDdayBadge(t);
        let ddayPrefix = '';
        if (t.status !== '완료') {
          if (ddayInfo.cls === 'dday-overdue') ddayPrefix = `D+${Math.abs(daysDiff(t.dueDate))} · `;
          else if (ddayInfo.cls === 'dday-today') ddayPrefix = 'D-DAY · ';
          else if (ddayInfo.cls === 'dday-tomorrow') ddayPrefix = 'D-1 · ';
        }
        return {
          id: t.id,
          title: `${ddayPrefix}[${t.status}] ${t.title}`,
          start: hasTime ? `${t.dueDate}T${t.dueTime}` : t.dueDate,
          allDay: !hasTime,
          classNames: [`fc-event-status-${t.status}`, ddayInfo.cls],
          extendedProps: { ...t }
        };
      });

    calendarInstance = new FullCalendar.Calendar(calendarEl, {
      initialView: 'dayGridMonth',
      locale: 'ko',
      headerToolbar: {
        left: 'prev,next today',
        center: 'title',
        right: 'dayGridMonth,timeGridWeek'
      },
      // #calendar-container 에 실제 높이를 줬으므로(08-tables.css) FullCalendar가
      // 자체 스크롤 영역을 만든다: all-day 줄/요일 헤더는 고정되고, 그 아래
      // 시간대(00시~24시)만 내부적으로 스크롤됨. scrollTime은 그 내부 스크롤의
      // 시작 위치를 오전 7시로 지정 - 00시~06시는 스크롤해야 보이는 상태로 시작.
      height: 'parent',
      scrollTime: '07:00:00',
      // FullCalendar는 기본적으로 종일(all-day) 이벤트는 "블록"(사각 배지),
      // 시간이 있는 이벤트는 "점+시간+제목" 목록 스타일로 서로 다르게 그린다
      // (dueTime 유무로 allDay가 갈리므로 이 앱은 두 스타일이 섞여서 나온다).
      // 상태별 색 점을 css/09-calendar.css에서 .fc-event-main-frame::before로
      // 직접 그리는데, 그 프레임은 "블록" 스타일에만 존재한다 - 전부 block으로
      // 강제해서 렌더링 구조를 통일해야 CSS가 모든 이벤트에 일관되게 먹는다.
      eventDisplay: 'block',
      events: events,
      eventClick: function(info) {
        openTaskModal(info.event.id);
      },
      // Design Ref: 2026-08-12 "업무달력을 Notion과 같은 형태로" - 빈 날짜
      // 칸에 마우스를 올리면 뜨는 "+" 버튼(css/09-calendar.css .cal-quick-add-btn,
      // 아래 dayCellDidMount)을 누르면 그 자리에서 제목만 입력해 업무를
      // 바로 추가하는 인라인 팝오버를 연다.
      dayCellDidMount: function(arg) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cal-quick-add-btn';
        btn.textContent = '+';
        btn.setAttribute('aria-label', '이 날짜에 업무 빠르게 추가');
        btn.setAttribute('data-tooltip', '빠른 추가');
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openCalendarQuickAdd(arg.date, btn);
        });
        arg.el.appendChild(btn);
      },
      editable: true,
      eventDrop: async function(info) {
        const taskId = info.event.id;
        const task = tasks.find(t => t.id === taskId);
        if (!task) return;
        const newDueDate = info.event.startStr.slice(0, 10);
        task.dueDate = newDueDate;
        if (info.event.allDay) {
          // 종일 영역으로 옮긴 경우: 이전에 저장된 시간이 있어도 종일 일정으로 되돌린다.
          task.dueTime = '';
          await saveTasks();
          showToast(`마감일이 ${newDueDate}(으)로 변경되었습니다.`);
        } else {
          // 시간대(타임 그리드)로 옮긴 경우: 이동한 시각을 그대로 고정 저장한다.
          const timeMatch = info.event.startStr.match(/T(\d{2}:\d{2})/);
          task.dueTime = timeMatch ? timeMatch[1] : '';
          await saveTasks();
          showToast(`마감일이 ${newDueDate} ${task.dueTime}(으)로 변경되었습니다.`);
        }
      }
    });

    calendarInstance.render();
  }

  // ── 캘린더 빠른 추가(2026-08-12, Notion 스타일 리디자인) ────────────────
  // 빈 날짜 칸에 마우스를 올렸을 때만 보이는 "+" 버튼(css/09-calendar.css
  // .cal-quick-add-btn, initCalendar의 dayCellDidMount)을 누르면 여는 작은
  // 인라인 팝오버 - 제목만 입력하고 Enter 한 번으로 그 날짜가 마감일인
  // 업무를 바로 만든다(업무 형태/담당자 등은 나중에 카드를 열어 채우면 됨 -
  // 큰 "업무추가" 모달과 달리 여기서는 속도가 우선). js/35b-phrase-autocomplete.js의
  // "body에 절대위치 팝오버를 붙였다 뗀다" 패턴을 그대로 따른다.
  let calQuickAddPopover = null;

  function closeCalendarQuickAdd() {
    if (calQuickAddPopover) {
      calQuickAddPopover.remove();
      calQuickAddPopover = null;
      document.removeEventListener('mousedown', handleCalQuickAddOutsideClick, true);
      document.removeEventListener('keydown', handleCalQuickAddKeydown, true);
    }
  }

  function handleCalQuickAddOutsideClick(e) {
    if (calQuickAddPopover && !calQuickAddPopover.contains(e.target)) closeCalendarQuickAdd();
  }

  function handleCalQuickAddKeydown(e) {
    if (e.key === 'Escape') closeCalendarQuickAdd();
  }

  // FullCalendar가 넘겨주는 Date는 로컬 자정 기준이라, toISOString()(UTC 변환)을
  // 쓰면 시간대에 따라 하루가 밀릴 수 있다 - todayStr()과 동일하게 로컬
  // 필드로 직접 조립한다.
  function formatDateStrLocal(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function openCalendarQuickAdd(date, anchorBtn) {
    closeCalendarQuickAdd();
    const dateStr = formatDateStrLocal(date);

    const box = document.createElement('div');
    box.className = 'cal-quick-add-popover';
    box.innerHTML = `
      <input type="text" id="cal-quick-add-input" placeholder="업무명 입력 후 Enter" maxlength="200">
      <div class="cal-quick-add-hint">${dateStr} 마감 · Esc로 취소</div>
    `;
    document.body.appendChild(box);

    const rect = anchorBtn.getBoundingClientRect();
    box.style.left = `${Math.min(rect.left + window.scrollX, window.innerWidth - 236)}px`;
    box.style.top = `${rect.bottom + window.scrollY + 4}px`;

    calQuickAddPopover = box;
    // mousedown(캡처 단계)으로 등록해야, 팝오버를 여는 이 클릭 자체가 곧바로
    // "바깥 클릭"으로 오인되어 즉시 닫히는 것을 피할 수 있다(다음 tick부터 감시).
    setTimeout(() => {
      document.addEventListener('mousedown', handleCalQuickAddOutsideClick, true);
      document.addEventListener('keydown', handleCalQuickAddKeydown, true);
    }, 0);

    const input = box.querySelector('#cal-quick-add-input');
    input.focus();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCalendarQuickAdd(dateStr, input.value);
      }
    });
  }

  // Design Ref: 2026-08-12 "업무달력에서 등록하는 업무카드는 수시업무 탭에
  // 우선 등록" - 소속 없는 순수 보드 카드 대신 수시업무(adhocTasks) 레코드로
  // 만들고 Work Board에도 연결된 카드를 함께 둔다(사내고객/사외고객/수시업무
  // 등록과 동일한 패턴, buildLinkedBoardTask 06-domain-logic.js). 이렇게
  // 만들어진 카드는 이후 업무 수정 모달의 "업무 형태" 토글로 사내고객/
  // 사외고객으로 전환할 수 있다(convertTaskSourceCategory).
  async function submitCalendarQuickAdd(dateStr, rawTitle) {
    const title = rawTitle.trim();
    if (!title) return;
    const receiptDate = todayStr();
    const newAdhocTask = {
      id: uid('adhoc'),
      title,
      type: types[0] || '기타',
      customerName: undefined,
      assignee: undefined,
      checklist: [],
      priority: '보통',
      receiptDate,
      processedDate: '',
      dueDate: dateStr,
      status: '대기',
      link: '',
      fileHandleKey: null,
      notes: ''
    };
    const linkedTask = buildLinkedBoardTask({
      title,
      type: newAdhocTask.type,
      receiptDate,
      dueDate: dateStr,
      link: '',
      fileHandleKey: null,
      notes: '',
      assignee: '',
      checklist: [],
      source: 'adhoc'
    });
    newAdhocTask.boardTaskId = linkedTask.id;
    adhocTasks.push(newAdhocTask);
    tasks.push(linkedTask);
    closeCalendarQuickAdd();
    await Promise.all([saveAdhocTasks(), saveTasks()]);
    render();
    showToast('수시업무로 등록되었습니다. Work Board에도 추가됐습니다.');
  }

  function renderCalendarContent() {
    if (calendarViewMode === 'google') {
      if (!gcalEmbedUrl) {
        return `<div class="gcal-setup-box">
          <p style="font-weight:700; font-size:15px; margin-bottom:6px;">🗓 구글 캘린더 연동 설정</p>
          <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin-bottom:14px;">
            구글 캘린더 웹사이트 → 좌측 내 캘린더에서 연동할 캘린더 옆 ⋮ 클릭 → <b>설정 및 공유</b> → <b>캘린더 통합</b> 항목의
            <b>퍼가기 코드(&lt;iframe&gt;...)</b> 또는 <b>공개 URL</b>을 통째로 복사해서 아래에 붙여넣으세요.<br>
            ※ 이 화면은 현재 브라우저에 로그인된 구글 계정을 그대로 사용합니다. 브라우저에서 구글 로그아웃 상태면 캘린더가 보이지 않습니다.
          </p>
          <textarea id="gcal-input" placeholder='예) <iframe src="https://calendar.google.com/calendar/embed?src=..."></iframe>  또는  https://calendar.google.com/calendar/embed?src=... 또는 캘린더ID(예: your_id@gmail.com)' style="width:100%; min-height:90px; font-size:12px;"></textarea>
          <div style="margin-top:10px; display:flex; gap:8px;">
            <button class="btn-primary" id="gcal-save-btn">연동하기</button>
          </div>
        </div>`;
      }
      return `<div class="gcal-embed-wrap">
        <iframe src="${escapeHtml(gcalEmbedUrl)}" style="border:0; width:100%; height:720px;" frameborder="0" scrolling="no"></iframe>
      </div>`;
    }
    return `<div id="calendar-container">
      <div id="calendar"></div>
    </div>`;
  }


  function attachCalendarTabEvents() {
    const viewBoardBtn = document.getElementById('cal-view-board');
    if (viewBoardBtn) {
      viewBoardBtn.addEventListener('click', () => { calendarViewMode = 'board'; render(); });
    }
    const viewGoogleBtn = document.getElementById('cal-view-google');
    if (viewGoogleBtn) {
      viewGoogleBtn.addEventListener('click', () => { calendarViewMode = 'google'; render(); });
    }

    if (calendarViewMode === 'google') {
      const saveBtn = document.getElementById('gcal-save-btn');
      if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
          const input = document.getElementById('gcal-input');
          const parsed = extractGcalEmbedUrl(input ? input.value : '');
          if (!parsed) {
            alert('구글 캘린더 주소를 확인해주세요. "캘린더 통합"의 퍼가기 코드나 공개 URL, 또는 캘린더 ID를 그대로 붙여넣어야 합니다.');
            return;
          }
          gcalEmbedUrl = parsed;
          await saveGcalEmbedUrl();
          render();
          showToast('구글 캘린더가 연동되었습니다.');
        });
      }
      const changeBtn = document.getElementById('gcal-change-btn');
      if (changeBtn) {
        changeBtn.addEventListener('click', async () => {
          if (!confirm('연동을 해제하고 다시 설정하시겠습니까?')) return;
          gcalEmbedUrl = '';
          await saveGcalEmbedUrl();
          render();
        });
      }
    } else {
      const icsBtn = document.getElementById('ics-export-btn');
      if (icsBtn) icsBtn.addEventListener('click', exportCalendarToIcs);
      document.querySelectorAll('.cal-filter-checkbox').forEach(chk => {
        chk.addEventListener('change', (e) => {
          const key = e.target.dataset.key;
          calendarFilters[key] = e.target.checked;
          initCalendar();
        });
      });
      initCalendar();
    }
  }

