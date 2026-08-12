/* ======================================================================
 * 01-state.js
 * 전역 상태(런타임 변수) 모음 - 앱의 '메모리'에 해당. 실제 값은 storage.js 의 load*() 함수들이 채워줌
 * ====================================================================== */

  let chartInstance = null;
  let trendChartInstance = null;
  let calendarInstance = null;
  let calendarFilters = { board: true, schedule: true, request: true, claim: true, adhoc: true };
  let calendarViewMode = 'board'; // 'board' = 보드 자체 달력(FullCalendar), 'google' = 구글캘린더 iframe 임베드
  let gcalEmbedUrl = '';          // 저장된 구글캘린더 "캘린더 통합" embed URL
  let pptReportPersonaPrompt = ''; // PPT 보고서 AI 구조화용 페르소나/작성 규칙 - 비어있으면 PPT_REPORT_PERSONA_DEFAULT 사용
  let anonymizeTerms = []; // [{ term, type: 'company'|'person' }] - PPT AI 구조화 시 가명 처리할 고객사/담당자명 목록(js/33-modal-ppt-report.js anonymizeText)
  // ppt-report-revamp(2026-08-04) - 기존 myPrompts(자유 개수)를 대체하는 고정
  // 5슬롯 프롬프트. 항상 길이 5 유지(빈 슬롯도 { slot, name:'', content:'', updatedAt:'' } 형태로 채움).
  let reportPrompts = []; // [{ slot: 1~5, name, content, updatedAt }]
  // 모달 재오픈 시 마지막 선택(주간/월간·기간·템플릿 종류) 복원용.
  let reportConfig = null; // { reportType, actualPeriod:{start,end}, planPeriod:{start,end} } | null(미저장)

  // ── 캘린더 연동(js/34-modal-gcal-sync.js) ──────────────────────────
  let googleOAuthClientId = '';      // Google Cloud Console에서 발급받아 붙여넣는 OAuth 클라이언트 ID(비밀값 아님)
  let googleCalendarAccountEmail = ''; // 연동된 구글 계정 이메일 - 비어있으면 "미연동" 상태
  let googleCalendarSyncEnabled = false; // "자동 동기화"(주기적 폴링) on/off
  let googleAccessToken = '';        // 짧은 수명 access token - 메모리에만 유지, 저장/백업 대상 아님(브라우저를 새로 열면 항상 다시 로그인 필요)
  let googleTokenClient = null;      // google.accounts.oauth2.initTokenClient()로 만든 인스턴스(연결 시 생성)
  let googleSyncPollTimer = null;    // 폴링 setInterval 핸들
  let googleTokenRefreshTimer = null; // 조용한 재인증(prompt:'none') setInterval 핸들
  let googleSyncLastPolledAt = '';   // 마지막 폴링 시각(ISO) - events.list의 updatedMin에 사용
  let completionLog = [];
  let selectedTaskIds = new Set();
  let selectedScheduleIds = new Set();
  let selectedRequestIds = new Set();
  let selectedClaimIds = new Set();
  let selectedAdhocIds = new Set();
  let bannerDismissed = false; // 마감 임박 배너를 닫으면 이번 접속(세션) 동안 다시 뜨지 않도록 유지
  // Design Ref: pwa-offline-support §5.2 — 설치 배너를 닫으면 이번 접속(세션) 동안만
  // 다시 뜨지 않는다(bannerDismissed와 동일 패턴, 영구 저장 없음 - beforeinstallprompt는
  // 다음 접속 때 새로 발생하므로 조건이 자연히 다시 평가됨).
  let installBannerDismissed = false;
  // "이미 앱으로 설치되어 있음" 안내 배너(pwaSwitchBanner, 09-render-core.js)의
  // 세션 dismiss - installBannerDismissed와 동일하게 영구 저장 없음.
  let pwaSwitchBannerDismissed = false;
  // 2026-08-10: 서버 모드 동기화(debouncedSync)가 연속 실패하면 true - 그동안
  // 저장은 로컬에만 남고 서버엔 반영이 안 되는데, 예전엔 console.error만 남기고
  // 사용자에게 아무 표시도 없어 "저장됨"으로 착각하기 쉬웠다. offlineBanner와
  // 같은 자리에 상시 배너로 노출한다(09-render-core.js). 다음 성공 시 false로.
  let syncHasPendingFailure = false;
  // 2026-08-10: 서버 모드인데 LAN IP로 http://(평문)로 접속한 경우(원래는
  // https://...5501/이어야 함) 1회 경고 배너 - installBannerDismissed와 동일하게
  // 세션 동안만 숨김(영구 저장 없음, 새로고침하면 다시 평가됨).
  let httpWarningBannerDismissed = false;
  // Design Ref: docs/02-design/features/completion-stamp-animation.design.md
  let completionStampEnabled = true; // 완료 도장 애니메이션 On/Off (기본 On)
  // Design Ref: board-card-view-mode. Work Board 탭 카드를 얼마나 자세히
  // 보여줄지 - 'standard'(기존 그대로) | 'compact'(제목+D-day만, 나머지는
  // 호버 시에만). 04-storage.js의 loadBoardCardViewMode()가 채운다.
  let boardCardViewMode = 'standard';
  // Design Ref: tooltip-toggle. 04-storage.js의 loadTooltipsEnabled()가 채우고,
  // document.body의 tooltips-off 클래스로 실제 표시 여부를 제어한다(기본 On).
  let tooltipsEnabled = true;
  // 다크모드 On/Off (기본 Off). 04-storage.js의 loadDarkModeEnabled()가 채우고,
  // document.body의 dark-mode 클래스로 실제 적용(css/01-variables.css의
  // body.dark-mode 블록 + css/13-dark-mode.css가 그 클래스를 보고 색을 바꿈).
  let darkModeEnabled = false;
  // 영구 저장(NOTICE_BANNER_DISMISSED_KEY) - 새로고침/재접속해도 유지된다.
  let noticeBannerDismissed = false;
  // QR 공유(업무 1건 → QR 코드, 휴대폰 카메라로 읽기 전용 스캔) On/Off (기본 Off).
  // 04-storage.js의 loadQrShareEnabled()가 채운다.
  let qrShareEnabled = false;

  let fileHandle = null;
  let lastFileModifiedTime = 0;

  let tasks = [];
  // 완료 후 ARCHIVE_AFTER_DAYS일이 지나 tasks에서 분리된 카드들. 보관함
  // 모달(26d-modal-archive.js)에서만 조회/복원/삭제하며, 메인 보드 렌더링에는
  // 전혀 관여하지 않는다.
  let archivedTasks = [];
  let requests = [];
  let claims = [];
  let monthlyTasks = [];
  let adhocTasks = [];
  let types = [];
  // archivedTasks와 동일한 개념을 사내고객/사외고객/수시업무에도 적용한
  // 보관 배열(2026-08-06). 각각 requests/claims/adhocTasks에서 완료 후
  // ARCHIVE_AFTER_DAYS일이 지난 항목만 분리해서 담는다.
  let archivedRequests = [];
  let archivedClaims = [];
  let archivedAdhocTasks = [];
  
  let currentFilter = '업무유형';
  // "🧰 관리 도구" 드롭다운의 열림/닫힘 상태. DOM class만으로 토글하면 메뉴 안의
  // 버튼(예: 초기화, 저장 폴더 지정)을 눌러 render()가 다시 실행될 때마다 툴바
  // HTML이 통째로 새로 그려지면서 항상 닫힌 상태로 초기화돼버리는 문제가 있어서,
  // 명시적으로 상태를 변수에 저장해두고 render()마다 이 값을 그대로 반영한다.
  let boardToolsMenuOpen = false;
  let searchQuery = '';
  let quickStatFilter = null; // null | 'active'(진행중 칩) | 'overdue'(지연됨 칩) - 보드 탭 카드 목록 빠른 필터
  // 사내고객/사외고객/수시업무/정기업무 탭 화면은 그대로 유지하면서, Work Board 탭
  // 안에서도 해당 카테고리(출처) 카드만 바로 걸러볼 수 있게 하는 빠른 필터.
  // null(전체) | 'request'(사내고객) | 'claim'(사외고객) | 'adhoc'(수시업무) | 'schedule'(정기업무)
  let boardCategoryFilter = null;
  
  let columnSortOrder = {
    '대기': { primary: 'date', dateSort: 'asc', titleSort: 'asc' },
    '진행중': { primary: 'date', dateSort: 'asc', titleSort: 'asc' },
    '검토대기': { primary: 'date', dateSort: 'asc', titleSort: 'asc' },
    '완료': { primary: 'date', dateSort: 'desc', titleSort: 'asc' }
  };
  // 보드 컬럼 헤더의 정렬 드롭다운 - 한 번에 하나의 컬럼에서만 열려있을 수
  // 있으므로(값이 null이거나 열려있는 컬럼명) boolean이 아니라 컬럼명을 담는다.
  let sortDropdownOpenCol = null;

  let currentTab = 'board';
  let scheduleMonth = null;
  let dataReady = false;

  // ── 마스터 비밀번호 잠금(js/04b-crypto-lock.js) ─────────────────────
  let encryptionEnabled = false; // 이 브라우저에 잠금이 설정되어 있는지(salt/verifier 존재 여부로 판단)
  let encryptionLocked = false;  // 잠금이 설정되어 있는데 아직 이번 세션에서 비밀번호를 확인 못한 상태
  let encryptionKey = null;      // 파생된 CryptoKey - 메모리에만 존재, 새로고침하면 사라짐(의도됨)
  let encryptionSalt = '';       // base64, 평문 저장(비밀 값 아님 - 키 유도 재현용)
  // 이 브라우저에 마스터 비밀번호가 한 번도 설정된 적이 없을 때(!encryptionEnabled)
  // 최초 진입을 막고 강제로 등록을 받기 위한 게이트 - initData()가 세우고
  // renderPasswordRegistrationEvents() 제출 성공 시 내려간다(js/04b-crypto-lock.js).
  let needsInitialPasswordSetup = false;

  // ── 계정/동기화(js/04c~e) - 2026-08-09부터 위 로컬 전용 잠금을 완전히 대체 ──
  // needsInitialPasswordSetup/encryptionLocked/encryptionEnabled/encryptionKey는
  // 그대로 재사용한다(의미만 "로컬 비밀번호"에서 "계정 로그인"으로 바뀜):
  //   needsInitialPasswordSetup=true  → 이 브라우저에 캐시된 계정이 없음(로그인/가입 화면)
  //   encryptionLocked=true           → 캐시된 계정은 있지만 이번 세션에 DEK가 아직 없음(비밀번호만 재입력)
  //   encryptionKey                   → 세션에 복원된 DEK(기존 코드 전부가 이 변수로 암복호화)
  let accessToken = '';
  let accountEmail = '';
  let accountSecurityQuestion = '';
  // 화면 전환용 UI 상태 - render()가 매번 HTML을 통째로 새로 그리는 기존 패턴과
  // 동일하게(currentTab 등) 전역에 둬야 재렌더 후에도 유지된다.
  let accountGateMode = 'login';      // 'login' | 'signup' | 'recovery-reveal' | 'forgot'
  let forgotPasswordStep = 1;         // 1: 본인확인, 2: 복구코드 입력, 3: 새 비밀번호
  let forgotPasswordState = null;     // { email, resetToken, kekRecoverySalt, wrappedDekRecovery, dek } - 단계 간 임시 보관
  // 1단계는 다시 이메일 입력/질문+답변 입력 두 하위 단계로 나뉜다(null이면
  // 아직 이메일만 입력한 상태 - 질문 문구를 몰라서 답변을 못 씀).
  let forgotPasswordQuestionText = null;

  // ── 서버 없이(file://) 모드(js/04l~m, docs/serverless-mode-design.md) ──
  // null(아직 선택 안 함) | 'server'(기존 계정+동기화) | 'local'(로컬 전용 잠금)
  let appMode = null;
  // 이번 페이지 수명 동안 사용자가 허용한 폴더 핸들(FileSystemDirectoryHandle) -
  // 새로고침하면 권한이 'prompt'로 되돌아갈 수 있어 다시 확인이 필요하다.
  let localModeDirHandle = null;
  // IndexedDB에 남아있던 핸들은 있지만 권한이 'granted'가 아니어서(세션 만료 등)
  // localModeDirHandle로 승격되지 못한 것 - 폴더를 처음부터 다시 고르게(showDirectoryPicker)
  // 하는 대신, 같은 핸들로 권한만 재확인(requestPermission)하는 가벼운 재연결
  // 화면(renderLocalReconnectHtml)에 쓰인다. tryRestoreLocalModeDirHandle()이 채운다.
  let localModeRememberedHandle = null;
  // 그 폴더의 workmate-local-store.json을 파싱해 메모리에 캐시한 것 -
  // { auth: {kekPasswordSalt, wrappedDekPassword, kekRecoverySalt, wrappedDekRecovery, dekVerifier} | null, kv: {...} }
  let localModeStore = null;
  // 화면 전환용 - 'forgot'이면 로그인 화면 대신 복구 코드 입력 화면을 그린다.
  let localModeGateMode = 'login'; // 'login' | 'forgot'
  // 로컬 모드 가입 직후 복구 코드를 1회만 보여주기 위한 임시 보관(서버 모드의
  // pendingRecoveryCode/pendingDekAfterSignup과 동일한 역할, js/04e-account-screens.js).
  let pendingLocalRecoveryCode = '';
  let pendingLocalDek = null;
  // 로컬 모드 "비밀번호를 잊었을 때" 2단계 진행 상태(서버 모드의
  // forgotPasswordStep/forgotPasswordState와 동일한 역할, 서버 왕복만 없음).
  let localForgotStep = 1;   // 1: 복구 코드 입력, 2: 새 비밀번호 입력
  let localForgotDek = null; // 1단계 통과 후 복원된 DEK - 2단계에서 재포장에 사용
  // 모드 선택에서 "서버 실행 모드"를 골랐고 이 브라우저에 캐시된 계정이 아직
  // 없을 때(=처음 쓰는 상황) 로그인 화면 대신 서버 실행 안내 화면을 한 번
  // 보여주기 위한 플래그. 2026-08-12: "한 번 보면 이후로는 계속 안 뜨게"
  // (사용자 요청)로 바뀌어, localStorage(SERVER_MODE_INFO_SEEN_KEY)에 남은
  // 값으로 초기화한다 - 이 시점엔 아직 로그인 전이라 safeStorage(암호화 저장소)를
  // 쓸 수 없다(PWA_INSTALLED_FLAG_KEY와 동일한 제약, local.html:107-110 참고).
  // localStorage가 막혀있으면(사생활 보호 모드 등) 조용히 "안 봄"으로 취급해
  // 안내를 다시 보여주는 쪽으로 폴백한다 - 앱 동작 자체를 막지 않기 위함.
  let serverModeInfoDismissed = false;
  try { serverModeInfoDismissed = localStorage.getItem(SERVER_MODE_INFO_SEEN_KEY) === '1'; } catch (e) { /* 폴백: 다시 보여줌 */ }

  // 위 serverModeInfoDismissed와 대칭 - "서버 없이(로컬) 모드"를 골랐을 때의
  // 안내 화면 플래그. 마찬가지로 2026-08-12부터 localStorage에 영속 저장.
  let localModeInfoDismissed = false;
  try { localModeInfoDismissed = localStorage.getItem(LOCAL_MODE_INFO_SEEN_KEY) === '1'; } catch (e) { /* 폴백: 다시 보여줌 */ }

  // local-privacy.html(PRIVACY_LOCKED_MODE) 전용 - localModeInfoDismissed와
  // 별도 플래그/키로 둔다. local.html/local-privacy.html 둘 다 appMode==='local'
  // 이라 하나로 합치면 "일반 로컬 모드 안내를 이미 봤다"가 "프라이버시 모드
  // 안내도 봤다"로 잘못 넘어갈 수 있다(반대도 마찬가지) - 두 페이지는 별개
  // 오리진처럼 각자 첫 방문에 각자의 안내를 봐야 한다(2026-08-12).
  let privacyModeInfoDismissed = false;
  try { privacyModeInfoDismissed = localStorage.getItem(PRIVACY_MODE_INFO_SEEN_KEY) === '1'; } catch (e) { /* 폴백: 다시 보여줌 */ }

  // ── 예전 로컬 전용 잠금 데이터 마이그레이션(js/04k-migrate-legacy-lock.js) ──
  // 계정 시스템 도입(2026-08-09) 이전에 이 브라우저에서 로컬 전용 비밀번호
  // 잠금을 쓰던 사용자의 데이터를 새 계정 체계로 옮기는 흐름의 상태.
  let legacyLockDetected = false;   // initData()가 예전 방식 저장 흔적을 찾았는지
  let legacyMigrationPending = false; // 예전 비밀번호 확인 후 메모리에 평문 복호화까지 끝났고, 새 계정 생성만 남은 상태

  // Design Ref: docs/02-design/features/security-hardening.design.md §1
  // 잠금 해제 실패 카운터/지연 - 새로고침하면 초기화됨(메모리 전용). 무차별
  // 대입 공격에 대한 실질 방어가 아니라 UI 지연일 뿐이라 영속화할 이유가 없다.
  let failedUnlockAttempts = 0;
  let lockoutUntilTs = 0;
  // 30분 무조작 자동 잠금(FR-09) 타이머 핸들과 세션 유지(FR-11)용 활동 감지에 같이 쓰인다.
  let idleLockTimerId = null;

  // 컬럼별 지연 렌더링(Lazy rendering) - 완료 컬럼처럼 카드가 아주 많이 쌓일 수
  // 있는 컬럼에서도 한 번에 DOM에 그리는 카드 수를 제한해 렌더링 비용을 줄인다.
  // 컬럼마다 처음엔 CARD_RENDER_BATCH개만 그리고, "더 보기"를 누르면 그만큼씩
  // 늘어난다(11-render-board.js/15-events-board.js 참고).
  const CARD_RENDER_BATCH = 60;
  let columnVisibleCount = {};
  // "전체 선택"은 화면에 실제로 그려진(지연 렌더링으로 잘린) 카드뿐 아니라
  // 현재 필터에 매칭되는 컬럼 전체 카드를 대상으로 해야 하므로, 렌더링 시점의
  // 전체 id 목록을 컬럼별로 따로 기억해둔다(15-events-board.js의 col-select-all
  // 핸들러가 사용).
  let columnAllIds = {};

  const app = document.getElementById('board-app');
