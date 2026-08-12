/* ======================================================================
 * 03-utils.js
 * 날짜 계산, ID 생성, HTML 이스케이프, 링크 파싱 등 순수 유틸 함수 모음 (다른 상태에 의존하지 않음)
 * ====================================================================== */

  // "관리 도구" 메뉴 등에서 쓰는 모노크롬 라인 아이콘(Lucide 스타일) 세트.
  // 외부 아이콘 폰트/라이브러리를 새로 추가하지 않고(오프라인/빌드 없는 이 앱의
  // 구조에 맞춰), 필요한 아이콘만 인라인 SVG path로 직접 정의해서 재사용한다.
  // currentColor를 써서 버튼 색(hover/active 등)을 그대로 물려받는다.
  const TOOL_ICON_PATHS = {
    ai: '<path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3z"/><path d="M19 14l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z"/>',
    archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>',
    chart: '<line x1="4" y1="20" x2="4" y2="12"/><line x1="10" y1="20" x2="10" y2="4"/><line x1="16" y1="20" x2="16" y2="9"/><line x1="2.5" y1="20" x2="21.5" y2="20"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="4" x2="9" y2="20"/>',
    download: '<path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/>',
    folder: '<path d="M3 7a1 1 0 0 1 1-1h4.5l2 2H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7z"/>',
    'folder-x': '<path d="M3 7a1 1 0 0 1 1-1h4.5l2 2H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7z"/><line x1="9.5" y1="12" x2="14.5" y2="17"/><line x1="14.5" y1="12" x2="9.5" y2="17"/>',
    history: '<path d="M3 11a9 9 0 1 1 2.6 6.4"/><path d="M3 15v-4h4"/><path d="M12 7v5l3 3"/>',
    upload: '<path d="M12 20V9"/><path d="M7 13l5-5 5 5"/><path d="M5 4h14"/>',
    link: '<path d="M9 15l6-6"/><path d="M13 5l1.5-1.5a3.5 3.5 0 0 1 5 5L18 10"/><path d="M11 19l-1.5 1.5a3.5 3.5 0 0 1-5-5L6 14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
    stamp: '<circle cx="12" cy="12" r="8"/><path d="M8.5 12.5l2.3 2.3L16 10"/>',
    megaphone: '<path d="M3 10v4a1 1 0 0 0 1 1h2l7 4V5L6 9H4a1 1 0 0 0-1 1z"/><path d="M14 8.5a4 4 0 0 1 0 7"/>',
    close: '<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    shield: '<path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z"/>',
    info: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><circle cx="12" cy="7.5" r="0.6" fill="currentColor" stroke="none"/>',
    // "사용 방식(서버/로컬) 전환" 메뉴 전용(2026-08-09) - 서로 반대 방향 화살표 두 개로 "전환"을 표현.
    swap: '<path d="M3 8h13"/><path d="M12 4l4 4-4 4"/><path d="M21 16H8"/><path d="M12 20l-4-4 4-4"/>',
    // QR 공유 토글 전용(2026-08-12) - QR 코드의 세 모서리 finder pattern + 우하단 모듈 몇 개로 단순화.
    qrcode: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="3" height="3" fill="currentColor" stroke="none"/><rect x="18" y="18" width="3" height="3" fill="currentColor" stroke="none"/><rect x="14" y="19" width="2" height="2" fill="currentColor" stroke="none"/><rect x="19" y="14" width="2" height="2" fill="currentColor" stroke="none"/>',
    // 다크모드 토글 전용(2026-08-12) - 초승달 모양.
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'
  };
  function toolIcon(name, size) {
    return `<svg class="tool-icon" width="${size || 18}" height="${size || 18}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOOL_ICON_PATHS[name] || ''}</svg>`;
  }

  // 탭/모달 헤더/토글 버튼처럼 기능을 대표하는 자리에 쓰는 색이 있는 브랜드
  // 아이콘 세트(icons/*.svg, 2026-08-06). toolIcon(모노크롬 라인 아이콘,
  // "관리 도구" 메뉴 전용)과는 별개의 용도 - 여기는 탭/뱃지에서 이모지 대신
  // 쓰는 기능별 컬러 일러스트다.
  const FEATURE_ICON_FILES = {
    board: 'board.svg',
    schedule: 'schedule.svg',
    'sales-request': 'sales-request.svg',
    'customer-request': 'customer-request.svg',
    adhoc: 'adhoc.svg',
    report: 'report.svg',
    'ai-summary': 'ai-summary.svg',
    archive: 'archive.svg'
  };
  function featureIcon(name, size) {
    const file = FEATURE_ICON_FILES[name];
    if (!file) return '';
    const s = size || 16;
    return `<img src="icons/${file}" class="feature-icon" width="${s}" height="${s}" alt="">`;
  }


  // 사용자가 붙여넣은 값(전체 <iframe> 코드 / embed URL / 캘린더 ID)에서
  // calendar.google.com 임베드 URL만 안전하게 뽑아낸다.
  function extractGcalEmbedUrl(raw) {
    if (!raw) return null;
    const val = raw.trim();
    if (!val) return null;

    // <iframe src="..."> 형태로 통째로 붙여넣은 경우
    const iframeMatch = val.match(/src=["']([^"']+)["']/i);
    const candidate = iframeMatch ? iframeMatch[1] : val;

    // 완전한 절대 URL(http/https)일 때만 URL 파싱을 시도한다.
    // (그렇지 않으면 "user@gmail.com" 같은 캘린더 ID가 상대경로로 잘못 해석될 수 있음)
    if (/^https?:\/\//i.test(candidate)) {
      try {
        const url = new URL(candidate);
        if (url.hostname !== 'calendar.google.com') return null;
        return url.toString();
      } catch (e) {
        return null;
      }
    }

    // URL이 아니라 캘린더 ID(이메일 형태 등)만 붙여넣은 경우
    if (/^[^\s<>"']+@[^\s<>"']+$/.test(val) || /^[a-z0-9._-]+$/i.test(val)) {
      return `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(val)}&ctz=Asia%2FSeoul`;
    }
    return null;
  }

  function uid(prefix) {
    return (prefix || 't') + Date.now() + Math.random().toString(36).slice(2, 8);
  }

  function todayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function currentYearMonth() {
    return todayStr().slice(0, 7);
  }

  function daysDiff(dateStr) {
    const today = new Date(todayStr() + 'T00:00:00');
    const target = new Date(dateStr + 'T00:00:00');
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
  }

  // 헤더 디지털시계(2026-08-12)에 쓰는 "8월 12일 (수) 14:35" 형식 - 초 단위는
  // 일부러 뺐다(분마다 업데이트되는 값이라 초까지 보여주면 실제로는 멈춰있는
  // 걸로 오해하기 쉬움). js/09-render-core.js updateHeaderClock() 참고.
  function formatHeaderClock() {
    const d = new Date();
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]}) ${hh}:${mm}`;
  }

  // "2026-08-03" -> "08/03" (보고서 등 짧은 표기가 필요한 곳에서 사용)
  function formatMMDD(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    return `${parts[1]}/${parts[2]}`;
  }


  function lastDayOfMonth(yearMonth) {
    const [y, m] = yearMonth.split('-').map(Number);
    return new Date(y, m, 0).getDate();
  }

  function computeDueDate(yearMonth, day) {
    const maxDay = lastDayOfMonth(yearMonth);
    const d = Math.min(Math.max(parseInt(day, 10) || 1, 1), maxDay);
    const [y, m] = yearMonth.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d);
    const dow = dateObj.getDay(); // 0=일요일 ... 6=토요일
    // 정기업무 마감일이 주말에 걸리면 다음 영업일로 자동 이동.
    // 토요일 -> 다음 월요일(+2일), 일요일 -> 다음 화요일(+2일). 월/연도가 바뀌어도
    // Date 객체 연산이므로 자동으로 정확히 넘어간다.
    if (dow === 6 || dow === 0) {
      dateObj.setDate(dateObj.getDate() + 2);
    }
    const yy = dateObj.getFullYear();
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  // 정기업무를 보드에 등록할 마감일을 "그 달의 항목 전체"를 놓고 한 번에 계산한다.
  // 1차: computeDueDate() 로 토요일->월요일(+2), 일요일->화요일(+2) 이동 적용.
  // 2차: 원래부터(이동 없이) 월요일에 등록되는 항목이, 토요일에서 옮겨온 항목과
  //      같은 날짜(그 월요일)에 겹치는 경우 -> 화요일로 하루 더 밀어서
  //      한 날짜에 업무가 몰려 엉키는 것을 방지한다.
  // 반환값: Map<정기업무 id, 최종 마감일 문자열>
  function computeScheduleDueDates(yearMonth, items) {
    const firstPass = items.map(item => {
      const maxDay = lastDayOfMonth(yearMonth);
      const d = Math.min(Math.max(parseInt(item.day, 10) || 1, 1), maxDay);
      const [y, m] = yearMonth.split('-').map(Number);
      const dow = new Date(y, m - 1, d).getDay();
      return { item, dow, date: computeDueDate(yearMonth, item.day) };
    });

    // 토요일에서 월요일로 옮겨간 날짜들의 집합
    const shiftedFromSaturday = new Set(
      firstPass.filter(r => r.dow === 6).map(r => r.date)
    );

    const result = new Map();
    firstPass.forEach(r => {
      let finalDate = r.date;
      // 원래부터 월요일(dow===1, 즉 이동 없이 그대로 월요일)이었는데, 그 날짜가
      // 토요일에서 옮겨온 항목과 겹친다면 화요일로 한 번 더 이동
      if (r.dow === 1 && shiftedFromSaturday.has(r.date)) {
        const [y, m, d] = r.date.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        dt.setDate(dt.getDate() + 1);
        finalDate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      }
      result.set(r.item.id, finalDate);
    });
    return result;
  }

  // 두 배열을 id 기준으로 합친다. 메모리에 있는 값(방금 만든 최신 수정사항)을
  // 우선하되, 디스크에는 있지만 메모리에는 없는 항목(예: 내가 이 파일을 다시
  // 읽어들이기 전에 외부 자동화가 추가해 놓은 항목)은 사라지지 않도록 그대로
  // 합쳐준다. 로컬 파일 동기화(04-storage.js)에서 저장 직전 충돌 방지에 사용.
  function mergeArraysById(memArr, diskArr) {
    if (!Array.isArray(diskArr)) return memArr;
    if (!Array.isArray(memArr)) return diskArr;
    const memIds = new Set(memArr.map(x => x && x.id));
    const onlyOnDisk = diskArr.filter(x => x && x.id && !memIds.has(x.id));
    return onlyOnDisk.length > 0 ? memArr.concat(onlyOnDisk) : memArr;
  }

  // ── PC/모바일 기기 간 JSON 병합(2026-08-12, Last-Write-Wins) ──────────────
  // 위 mergeArraysById와는 푸는 문제가 다르다 - 그건 "메모리가 항상 이기고
  // 디스크에만 있는 항목만 잃지 않게 추가"하는 단일 기기(로컬 파일 재동기화)용
  // 규칙이고, 이건 "서로 다른 두 기기가 오프라인 상태로 각자 독립적으로
  // 같은 업무를 수정했을 수 있으니, 레코드(업무)별 timestamp를 비교해서
  // 실제로 더 최근에 수정된 쪽이 이긴다"는 양방향 동기화 규칙이다.
  //
  // 각 업무 객체는 { id, timestamp, ... } 형태여야 하고, timestamp는
  // epoch ms(Number) 또는 Date.parse가 읽을 수 있는 ISO 문자열(String) 둘 다
  // 허용한다. 병합 결과의 각 업무에는 어느 기기에서 채택됐는지 deviceType이
  // 남아 출처를 추적할 수 있다(요구사항 §2 "데이터 손실 방지"는 한쪽에만
  // 있는 id를 그대로 살려두는 것으로 보장됨 - 아래 Map에 없던 id는 무조건
  // 추가되고, 있던 id만 timestamp 비교 후 교체됨).
  function toTimestampMs(ts) {
    if (typeof ts === 'number') return ts;
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  // snapshotA/snapshotB: { deviceType: 'PC'|'MOBILE', tasks: [{ id, timestamp, ... }] }
  // 반환값: { tasks: [...] } - 병합된 업무 배열 하나(순서 보장 없음, id 기준 유일).
  //
  // 최적화: 두 배열을 서로 훑는 순진한 O(n*m) 비교 대신, id -> 레코드 Map
  // 하나에 두 스냅샷을 순서대로 흡수(absorb)시키면서 이미 있는 id면
  // timestamp만 비교해 교체하는 O(n+m) 단일 패스로 처리한다.
  function mergeDeviceSnapshots(snapshotA, snapshotB) {
    const merged = new Map();

    const absorb = (snapshot) => {
      if (!snapshot || !Array.isArray(snapshot.tasks)) return;
      const device = snapshot.deviceType;
      snapshot.tasks.forEach(record => {
        if (!record || !record.id) return; // id 없는 레코드는 충돌 판정이 불가능하므로 건너뜀
        const existing = merged.get(record.id);
        const tagged = { ...record, deviceType: record.deviceType || device };
        // 동률(정확히 같은 timestamp)이면 나중에 absorb된 쪽을 채택 - 두 기기가
        // 정확히 같은 밀리초에 저장할 확률은 거의 없고, 그런 경우라도 어느
        // 쪽을 골라도 데이터 유실 없이 최신 내용이 반영되므로 결과에 무해하다.
        if (!existing || toTimestampMs(tagged.timestamp) >= toTimestampMs(existing.timestamp)) {
          merged.set(record.id, tagged);
        }
      });
    };

    absorb(snapshotA);
    absorb(snapshotB);

    return { tasks: Array.from(merged.values()) };
  }

  function showToast(msg, duration) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.remove('show'), duration || 1800);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
  }

  // "관련 링크"에 입력된 값을 클릭 가능한 링크로 바꿀 수 있는지 판별한다.
  // - http(s):// 웹 링크
  // - file:// 로 이미 시작하는 링크
  // - D:\폴더\파일.xlsx 같은 윈도우 절대경로
  // - \\서버\공유\파일 같은 네트워크(UNC) 경로
  // 그 외 텍스트(참고 메모 등)는 클릭 불가한 일반 텍스트로 남겨둔다.
  // 주의: file:// 바로가기는 이 보드 자체가 로컬 파일(file:///...)로 열려 있을 때만 동작한다.
  // https 서버에 올린 상태에서는 브라우저 보안 정책으로 file:// 링크가 차단된다.
  // "홍길동 <hong@sejongtelecom.net>" 또는 "hong@sejongtelecom.net" 형태의
  // 메일 From 헤더 문자열에서 실제 이메일 주소만 뽑아낸다. 못 찾으면 빈 문자열.
  function extractEmailAddress(fromHeader) {
    if (!fromHeader) return '';
    const str = String(fromHeader);
    const angleMatch = str.match(/<([^<>@\s]+@[^<>\s]+)>/);
    if (angleMatch) return angleMatch[1].trim();
    const bareMatch = str.match(/([^\s<>"']+@[^\s<>"']+)/);
    return bareMatch ? bareMatch[1].trim() : '';
  }

  // 발신자 이메일 주소의 도메인이 사내 도메인(COMPANY_DOMAINS)이면 'internal',
  // 그 외(외부 도메인이거나 주소를 알 수 없는 경우)엔 'external'을 반환한다.
  // 항상 둘 중 하나를 반환하므로, 파싱 실패 시에도 안전하게 기본값(external)으로
  // 떨어진다(29-email-attach.js 드롭 처리의 예외 안전성 요구사항과 연결됨).
  function classifyCustomerType(emailAddress) {
    if (!emailAddress || emailAddress.indexOf('@') < 0) return 'external';
    const domain = emailAddress.split('@').pop().toLowerCase().trim();
    const isInternal = COMPANY_DOMAINS.some(d => {
      const target = d.toLowerCase();
      return domain === target || domain.endsWith('.' + target);
    });
    return isInternal ? 'internal' : 'external';
  }

  // 메일 제목/본문에 섞여 있을 수 있는 HTML 태그를 제거해 순수 텍스트만 남긴다.
  // 모달 입력칸은 .value로 채워지므로 원래도 스크립트가 실행될 위험은 없지만,
  // "<...>" 잔재가 화면에 그대로 노출되지 않도록 한 번 더 방어적으로 정리한다.
  function sanitizePlainText(str) {
    if (!str) return '';
    return String(str).replace(/<[^>]*>/g, '').trim();
  }

  function resolveLinkHref(raw) {
    if (!raw) return null;
    const val = raw.trim();
    if (!val) return null;

    if (/^https?:\/\//i.test(val)) {
      return { href: val, icon: '🔗', label: '링크' };
    }
    if (/^file:\/\//i.test(val)) {
      return { href: val, icon: '📁', label: '파일 열기' };
    }

    let m = val.match(/^([a-zA-Z]):[\\\/](.*)$/);
    if (m) {
      const drive = m[1].toUpperCase();
      const rest = m[2].replace(/\\/g, '/').split('/').filter(Boolean).map(encodeURIComponent).join('/');
      return { href: `file:///${drive}:/${rest}`, icon: '📁', label: '파일 열기' };
    }

    m = val.match(/^\\\\([^\\]+)\\(.*)$/);
    if (m) {
      const server = encodeURIComponent(m[1]);
      const rest = m[2].replace(/\\/g, '/').split('/').filter(Boolean).map(encodeURIComponent).join('/');
      return { href: `file://${server}/${rest}`, icon: '📁', label: '파일 열기' };
    }

    return null;
  }

